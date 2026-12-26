import type {
  BallEvent,
  BatsmanStat,
  BowlerStat,
  InningsScore,
  MatchInfo,
  MatchScorecard,
  PredictionBucket,
} from './types.js';

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const remBalls = legalBalls % 6;
  return `${completedOvers}.${remBalls}`;
}

export function computeRunRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return (runs / (legalBalls / 6)).toFixed(2);
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePredictionBucket(
  actualRuns: number,
  predicted: PredictionBucket
): number {
  const actualBucket = getBucketForRuns(actualRuns);
  if (actualBucket === predicted) return 10;

  // Adjacent ("next") bucket awards 3 points
  if (
    (actualBucket === '0-5' && predicted === '6-10') ||
    (actualBucket === '6-10' && (predicted === '0-5' || predicted === '11+')) ||
    (actualBucket === '11+' && predicted === '6-10')
  ) {
    return 3;
  }

  return 0;
}

export function isValidBucket(bucket: string): bucket is PredictionBucket {
  return bucket === '0-5' || bucket === '6-10' || bucket === '11+';
}

/**
 * An over is locked once its first ball has been bowled, or if the innings/over is already in the past.
 */
export function isOverLocked(
  currentInnings: number,
  ballsInCurrentInnings: BallEvent[],
  targetInnings: number,
  targetOver: number,
  oversPerInnings: number
): { locked: boolean; reason?: string } {
  if (targetOver < 0 || targetOver >= oversPerInnings) {
    return { locked: true, reason: `Over must be between 0 and ${oversPerInnings - 1}` };
  }
  if (targetInnings < currentInnings) {
    return { locked: true, reason: 'That innings has already finished' };
  }
  if (targetInnings === currentInnings) {
    const hasStarted = ballsInCurrentInnings.some((b) => b.over === targetOver);
    if (hasStarted) {
      return { locked: true, reason: `Over ${targetOver + 1} has already started and is locked` };
    }
    const maxOverBowled = ballsInCurrentInnings.reduce(
      (max, b) => Math.max(max, b.over),
      -1
    );
    if (targetOver <= maxOverBowled) {
      return { locked: true, reason: `Over ${targetOver + 1} is already locked` };
    }
  }
  return { locked: false };
}

export function computeScorecard(
  match: MatchInfo,
  cycleBalls: BallEvent[],
  latestSeq: number
): MatchScorecard {
  const inningsMap = new Map<number, BallEvent[]>();
  inningsMap.set(1, []);
  if (match.currentInnings === 2 || cycleBalls.some((b) => b.innings === 2)) {
    inningsMap.set(2, []);
  }

  for (const ball of cycleBalls) {
    const list = inningsMap.get(ball.innings) ?? [];
    list.push(ball);
    inningsMap.set(ball.innings, list);
  }

  const inningsScores: InningsScore[] = [];
  const battingCard: Record<number, BatsmanStat[]> = {};
  const bowlingCard: Record<number, BowlerStat[]> = {};

  for (const [innNum, balls] of Array.from(inningsMap.entries()).sort(
    (a, b) => a[0] - b[0]
  )) {
    const battingTeam = innNum === 1 ? match.teamA.name : match.teamB.name;
    const bowlingTeam = innNum === 1 ? match.teamB.name : match.teamA.name;

    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    let extras = 0;

    const batMap = new Map<string, BatsmanStat>();
    const bowlMap = new Map<string, BowlerStat>();

    const getBat = (name: string): BatsmanStat => {
      let entry = batMap.get(name);
      if (!entry) {
        entry = {
          name,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          strikeRate: '0.0',
          out: false,
          dismissal: null,
        };
        batMap.set(name, entry);
      }
      return entry;
    };

    const getBowl = (name: string): BowlerStat => {
      let entry = bowlMap.get(name);
      if (!entry) {
        entry = {
          name,
          legalBalls: 0,
          overs: '0.0',
          runs: 0,
          wickets: 0,
          economy: '0.00',
        };
        bowlMap.set(name, entry);
      }
      return entry;
    };

    for (const b of balls) {
      runs += b.totalRuns;
      extras += b.extraRuns;
      if (b.legalBall) legalBalls += 1;
      if (b.isWicket) wickets += 1;

      const striker = getBat(b.striker);
      getBat(b.nonStriker); // ensure non-striker appears in card
      if (b.extraType !== 'wide') {
        striker.balls += 1;
      }
      striker.runs += b.batsmanRuns;
      if (b.batsmanRuns === 4) striker.fours += 1;
      if (b.batsmanRuns === 6) striker.sixes += 1;

      if (b.isWicket && b.dismissedPlayer) {
        const dismissed = getBat(b.dismissedPlayer);
        dismissed.out = true;
        dismissed.dismissal =
          b.wicketType === 'runout'
            ? 'run out'
            : `${b.wicketType ?? 'out'} b ${b.bowler}`;
      }

      const bowler = getBowl(b.bowler);
      if (b.legalBall) bowler.legalBalls += 1;
      if (b.extraType !== 'bye' && b.extraType !== 'legbye') {
        bowler.runs += b.totalRuns;
      }
      if (b.isWicket && b.wicketType !== 'runout') {
        bowler.wickets += 1;
      }
    }

    for (const bat of batMap.values()) {
      bat.strikeRate =
        bat.balls > 0 ? ((bat.runs / bat.balls) * 100).toFixed(1) : '0.0';
    }
    for (const bowl of bowlMap.values()) {
      bowl.overs = formatOvers(bowl.legalBalls);
      bowl.economy =
        bowl.legalBalls > 0
          ? (bowl.runs / (bowl.legalBalls / 6)).toFixed(2)
          : '0.00';
    }

    inningsScores.push({
      innings: innNum,
      battingTeam,
      bowlingTeam,
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate: computeRunRate(runs, legalBalls),
      extras,
    });

    battingCard[innNum] = Array.from(batMap.values());
    bowlingCard[innNum] = Array.from(bowlMap.values());
  }

  const currentInningsScore =
    inningsScores.find((s) => s.innings === match.currentInnings) ??
    inningsScores[0];

  const currentInningsBalls = inningsMap.get(match.currentInnings) ?? [];
  const completedOvers = Math.floor(currentInningsScore.legalBalls / 6);
  const legalBallsInCurrentOver = currentInningsScore.legalBalls % 6;

  // Current over index (0-based): if legalBallsInCurrentOver === 0 and we have balls in completedOvers-1?
  // Wait: if 6 legal balls were just bowled, currentOver is completedOvers (the upcoming over) if no ball of it has been bowled yet,
  // but for display of "this over", if the last ball was the 6th legal ball of over N, show over N until over N+1 starts.
  const lastBall = currentInningsBalls[currentInningsBalls.length - 1];
  const currentOver =
    legalBallsInCurrentOver > 0
      ? completedOvers
      : lastBall && lastBall.over === completedOvers
        ? completedOvers
        : completedOvers;

  const displayOverIndex =
    legalBallsInCurrentOver === 0 && lastBall
      ? lastBall.over
      : completedOvers;

  const currentOverBalls = currentInningsBalls.filter(
    (b) => b.over === displayOverIndex
  );

  const currentBatters = battingCard[match.currentInnings] ?? [];
  const currentBowlers = bowlingCard[match.currentInnings] ?? [];

  const striker = lastBall
    ? currentBatters.find((b) => b.name === lastBall.striker) ?? null
    : null;
  const nonStriker = lastBall
    ? currentBatters.find((b) => b.name === lastBall.nonStriker) ?? null
    : null;
  const currentBowler = lastBall
    ? currentBowlers.find((b) => b.name === lastBall.bowler) ?? null
    : null;

  return {
    match,
    latestSeq,
    inningsScores,
    currentInningsScore,
    currentOver,
    legalBallsInCurrentOver,
    currentOverBalls,
    striker,
    nonStriker,
    currentBowler,
    battingCard,
    bowlingCard,
    recentBalls: [...cycleBalls].slice(-18).reverse(),
  };
}
