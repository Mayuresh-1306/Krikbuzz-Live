import type { KrikbuzzDB } from './db.js';
import type { PubSubBus } from './pubsub.js';
import {
  computeScorecard,
  formatOvers,
  scorePredictionBucket,
} from './cricket.js';
import {
  generateBallCommentary,
  generateInningsSummaryHighlights,
} from './ai.js';
import type { BallEvent, ExtraType, MatchInfo, WicketType } from './types.js';

export interface CustomDeliveryInput {
  batsmanRuns?: number;
  extraRuns?: number;
  extraType?: ExtraType;
  isWicket?: boolean;
  wicketType?: WicketType;
}

export class MatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private completedWaitTicks = 0;
  private running = false;

  constructor(
    private db: KrikbuzzDB,
    private pubsub: PubSubBus
  ) {}

  startDemoLoop(intervalMs = 2500): void {
    if (this.timer) return;
    this.running = true;
    // Emit an initial ball quickly if demo has no balls yet
    const existing = this.db.getLatestSeq('demo');
    if (existing === 0) {
      void this.stepMatch('demo');
    }
    this.timer = setInterval(() => {
      if (!this.running) return;
      void this.stepMatch('demo');
    }, intervalMs);
  }

  stopDemoLoop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isLoopRunning(): boolean {
    return this.running;
  }

  async stepMatch(
    matchId: string,
    custom?: CustomDeliveryInput
  ): Promise<BallEvent | null> {
    const match = this.db.getMatch(matchId);
    if (!match) return null;

    // Handle completed match looping for always-live demo
    if (match.status === 'completed') {
      if (!custom && this.completedWaitTicks < 2) {
        this.completedWaitTicks += 1;
        return null;
      }
      this.completedWaitTicks = 0;
      const nextCycle = match.currentCycle + 1;
      this.db.updateMatchState(matchId, {
        status: 'live',
        currentCycle: nextCycle,
        currentInnings: 1,
        target: null,
        resultText: null,
      });
      const updatedMatch = this.db.getMatch(matchId)!;
      const scorecard = computeScorecard(
        updatedMatch,
        [],
        this.db.getLatestSeq(matchId)
      );
      await this.pubsub.publish(matchId, { type: 'match_state', scorecard });
      return this.deliverBall(updatedMatch, custom);
    }

    return this.deliverBall(match, custom);
  }

  private async deliverBall(
    match: MatchInfo,
    custom?: CustomDeliveryInput
  ): Promise<BallEvent> {
    const cycleBalls = this.db.getCycleBalls(match.id, match.currentCycle);
    const innBalls = cycleBalls.filter((b) => b.innings === match.currentInnings);

    const battingTeamObj =
      match.currentInnings === 1 ? match.teamA : match.teamB;
    const bowlingTeamObj =
      match.currentInnings === 1 ? match.teamB : match.teamA;

    const legalBallsSoFar = innBalls.filter((b) => b.legalBall).length;
    const currentOver = Math.floor(legalBallsSoFar / 6);
    const legalInOver = legalBallsSoFar % 6;

    // Determine striker, non-striker, and bowler
    const { striker, nonStriker, bowler } = this.resolvePlayers(
      innBalls,
      battingTeamObj.players,
      bowlingTeamObj.players,
      currentOver
    );

    // Generate realistic T20 delivery outcome (or use admin custom input)
    const outcome = custom
      ? this.normalizeCustomOutcome(custom)
      : this.generateRandomOutcome();

    const legalBall =
      outcome.extraType !== 'wide' && outcome.extraType !== 'noball';
    const ballInOver = legalBall ? legalInOver + 1 : legalInOver + 1;
    const totalRuns = outcome.batsmanRuns + outcome.extraRuns;
    const nextSeq = this.db.getLatestSeq(match.id) + 1;

    const ball = this.db.insertBall({
      matchId: match.id,
      seq: nextSeq,
      cycle: match.currentCycle,
      innings: match.currentInnings,
      over: currentOver,
      ballInOver,
      legalBall,
      batsmanRuns: outcome.batsmanRuns,
      extraRuns: outcome.extraRuns,
      totalRuns,
      extraType: outcome.extraType,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedPlayer: outcome.isWicket ? striker : null,
      striker,
      nonStriker,
      bowler,
      battingTeam: battingTeamObj.name,
      bowlingTeam: bowlingTeamObj.name,
      commentary: null,
      createdAt: new Date().toISOString(),
    });

    // Compute updated scorecard
    const updatedCycleBalls = [...cycleBalls, ball];
    const updatedInnBalls = updatedCycleBalls.filter(
      (b) => b.innings === match.currentInnings
    );
    const newLegalBalls = updatedInnBalls.filter((b) => b.legalBall).length;
    const newWickets = updatedInnBalls.filter((b) => b.isWicket).length;
    const newRuns = updatedInnBalls.reduce((sum, b) => sum + b.totalRuns, 0);

    const maxLegalBalls = match.oversPerInnings * 6;
    const inningsEnded =
      newWickets >= 10 ||
      newLegalBalls >= maxLegalBalls ||
      (match.currentInnings === 2 &&
        match.target !== null &&
        newRuns >= match.target);

    const overJustCompleted =
      (legalBall && newLegalBalls % 6 === 0) || inningsEnded;

    // Update match state BEFORE broadcasting so match_state / scorecard is accurate
    let nextMatchState = match;
    let completedInningsSummary = null;

    if (inningsEnded) {
      const scorecardBeforeTransition = computeScorecard(
        match,
        updatedCycleBalls,
        nextSeq
      );
      const innScore = scorecardBeforeTransition.currentInningsScore;
      const batters =
        scorecardBeforeTransition.battingCard[match.currentInnings] ?? [];
      const bowlers =
        scorecardBeforeTransition.bowlingCard[match.currentInnings] ?? [];

      // G2: Generate AI innings summary asynchronously or fast
      const highlights = await generateInningsSummaryHighlights(
        innScore,
        batters,
        bowlers
      );
      completedInningsSummary = this.db.saveInningsSummary({
        matchId: match.id,
        cycle: match.currentCycle,
        innings: match.currentInnings,
        battingTeam: innScore.battingTeam,
        runs: innScore.runs,
        wickets: innScore.wickets,
        overs: innScore.overs,
        highlights,
        createdAt: new Date().toISOString(),
      });

      if (match.currentInnings === 1) {
        this.db.updateMatchState(match.id, {
          status: 'live',
          currentInnings: 2,
          target: newRuns + 1,
        });
      } else {
        const target = match.target ?? 0;
        const resultText =
          newRuns >= target
            ? `${battingTeamObj.name} won by ${10 - newWickets} wickets`
            : newRuns === target - 1
              ? 'Match Tied!'
              : `${bowlingTeamObj.name} won by ${target - 1 - newRuns} runs`;

        this.db.updateMatchState(match.id, {
          status: 'completed',
          resultText,
        });
      }
      nextMatchState = this.db.getMatch(match.id)!;
    }

    const scorecard = computeScorecard(
      nextMatchState,
      updatedCycleBalls,
      nextSeq
    );

    // M3 & M6(a): Broadcast ball immediately (never blocked by AI commentary)
    await this.pubsub.publish(match.id, {
      type: 'ball',
      ...ball,
      scorecard,
    });

    // M6(a): Generate 1-line AI commentary asynchronously
    void generateBallCommentary(ball).then(async (commentary) => {
      this.db.updateBallCommentary(match.id, ball.seq, commentary);
      await this.pubsub.publish(match.id, {
        type: 'commentary',
        matchId: match.id,
        seq: ball.seq,
        commentary,
      });
    });

    // M4: Score predictions if the over just completed
    if (overJustCompleted) {
      const overRuns = updatedInnBalls
        .filter((b) => b.over === currentOver)
        .reduce((sum, b) => sum + b.totalRuns, 0);

      const unscored = this.db.getUnscoredPredictionsForOver(
        match.id,
        match.currentCycle,
        match.currentInnings,
        currentOver
      );
      for (const pred of unscored) {
        const pts = scorePredictionBucket(overRuns, pred.bucket);
        this.db.scorePrediction(pred.id, pts, overRuns);
      }

      const leaderboard = this.db.getLeaderboard(match.id);
      await this.pubsub.publish(match.id, {
        type: 'leaderboard',
        matchId: match.id,
        innings: match.currentInnings,
        over: currentOver,
        actualRuns: overRuns,
        leaderboard,
      });
    }

    // G2: Broadcast innings summary if innings ended
    if (completedInningsSummary) {
      await this.pubsub.publish(match.id, {
        type: 'innings_summary',
        matchId: match.id,
        summary: completedInningsSummary,
        match: nextMatchState,
      });
    }

    return ball;
  }

  private resolvePlayers(
    innBalls: BallEvent[],
    battingOrder: string[],
    bowlingOrder: string[],
    currentOver: number
  ): { striker: string; nonStriker: string; bowler: string } {
    // Bowlers rotate from indices 6..10
    const bowlers = bowlingOrder.slice(6);
    const bowler = bowlers[currentOver % bowlers.length] ?? bowlingOrder[0];

    if (innBalls.length === 0) {
      return {
        striker: battingOrder[0],
        nonStriker: battingOrder[1],
        bowler,
      };
    }

    const last = innBalls[innBalls.length - 1];
    const wicketsFallen = innBalls.filter((b) => b.isWicket).length;
    let striker = last.striker;
    let nonStriker = last.nonStriker;

    if (last.isWicket) {
      const nextBatterIdx = Math.min(wicketsFallen + 1, battingOrder.length - 1);
      striker = battingOrder[nextBatterIdx];
    } else if (last.batsmanRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    // Swap ends at the start of a new over
    if (last.over !== currentOver) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    return { striker, nonStriker, bowler };
  }

  private normalizeCustomOutcome(custom: CustomDeliveryInput): {
    batsmanRuns: number;
    extraRuns: number;
    extraType: ExtraType;
    isWicket: boolean;
    wicketType: WicketType;
  } {
    const extraType = custom.extraType ?? null;
    const isWicket = Boolean(custom.isWicket);
    const batsmanRuns = Math.max(0, Math.min(6, custom.batsmanRuns ?? 0));
    const extraRuns =
      extraType === 'wide' || extraType === 'noball'
        ? Math.max(1, custom.extraRuns ?? 1)
        : Math.max(0, custom.extraRuns ?? 0);

    return {
      batsmanRuns: extraType === 'wide' ? 0 : batsmanRuns,
      extraRuns,
      extraType,
      isWicket,
      wicketType: isWicket ? custom.wicketType ?? 'caught' : null,
    };
  }

  private generateRandomOutcome(): {
    batsmanRuns: number;
    extraRuns: number;
    extraType: ExtraType;
    isWicket: boolean;
    wicketType: WicketType;
  } {
    const r = Math.random();
    if (r < 0.055) {
      const wicketTypes: WicketType[] = [
        'caught',
        'bowled',
        'lbw',
        'runout',
        'stumped',
      ];
      return {
        batsmanRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        wicketType: wicketTypes[Math.floor(Math.random() * wicketTypes.length)],
      };
    }
    if (r < 0.095) {
      return {
        batsmanRuns: 0,
        extraRuns: 1,
        extraType: 'wide',
        isWicket: false,
        wicketType: null,
      };
    }
    if (r < 0.115) {
      return {
        batsmanRuns: Math.random() < 0.4 ? 4 : 1,
        extraRuns: 1,
        extraType: 'noball',
        isWicket: false,
        wicketType: null,
      };
    }
    if (r < 0.36) {
      return {
        batsmanRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
      };
    }
    if (r < 0.68) {
      return {
        batsmanRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
      };
    }
    if (r < 0.78) {
      return {
        batsmanRuns: 2,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
      };
    }
    if (r < 0.91) {
      return {
        batsmanRuns: 4,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
      };
    }
    return {
      batsmanRuns: 6,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
    };
  }
}
