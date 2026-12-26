import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRunRate,
  computeScorecard,
  formatOvers,
  isOverLocked,
  scorePredictionBucket,
} from '../server/src/cricket.js';
import { moderateChatMessage } from '../server/src/ai.js';
import type { BallEvent, MatchInfo } from '../server/src/types.js';

const mockMatch: MatchInfo = {
  id: 'demo',
  title: 'Team A vs Team B',
  venue: 'Mumbai',
  format: 'T5',
  oversPerInnings: 5,
  status: 'live',
  teamA: { name: 'Team A', shortName: 'TA', color: '#000', players: ['P1', 'P2'] },
  teamB: { name: 'Team B', shortName: 'TB', color: '#111', players: ['B1', 'B2'] },
  currentCycle: 1,
  currentInnings: 1,
  target: null,
  resultText: null,
  createdAt: new Date().toISOString(),
};

describe('Cricket Engine Unit Tests', () => {
  it('formats overs from legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(13), '2.1');
  });

  it('computes run rate accurately', () => {
    assert.equal(computeRunRate(0, 0), '0.00');
    assert.equal(computeRunRate(12, 6), '12.00');
    assert.equal(computeRunRate(15, 10), '9.00');
  });

  it('scores prediction buckets with 10 exact, 3 adjacent, 0 otherwise', () => {
    assert.equal(scorePredictionBucket(4, '0-5'), 10);
    assert.equal(scorePredictionBucket(4, '6-10'), 3);
    assert.equal(scorePredictionBucket(4, '11+'), 0);

    assert.equal(scorePredictionBucket(8, '6-10'), 10);
    assert.equal(scorePredictionBucket(8, '0-5'), 3);
    assert.equal(scorePredictionBucket(8, '11+'), 3);

    assert.equal(scorePredictionBucket(14, '11+'), 10);
    assert.equal(scorePredictionBucket(14, '6-10'), 3);
    assert.equal(scorePredictionBucket(14, '0-5'), 0);
  });

  it('locks overs once started or completed', () => {
    const balls: BallEvent[] = [
      {
        id: 1,
        matchId: 'demo',
        seq: 1,
        cycle: 1,
        innings: 1,
        over: 0,
        ballInOver: 1,
        legalBall: true,
        batsmanRuns: 1,
        extraRuns: 0,
        totalRuns: 1,
        extraType: null,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        striker: 'P1',
        nonStriker: 'P2',
        bowler: 'B1',
        battingTeam: 'Team A',
        bowlingTeam: 'Team B',
        commentary: null,
        createdAt: new Date().toISOString(),
      },
    ];

    assert.equal(isOverLocked(1, balls, 1, 0, 5).locked, true);
    assert.equal(isOverLocked(1, balls, 1, 1, 5).locked, false);
    assert.equal(isOverLocked(2, balls, 1, 2, 5).locked, true);
    assert.equal(isOverLocked(1, balls, 1, 5, 5).locked, true);
  });

  it('counts wides in runs/RR but not in legal balls/overs', () => {
    const balls: BallEvent[] = [
      {
        id: 1,
        matchId: 'demo',
        seq: 1,
        cycle: 1,
        innings: 1,
        over: 0,
        ballInOver: 1,
        legalBall: false,
        batsmanRuns: 0,
        extraRuns: 1,
        totalRuns: 1,
        extraType: 'wide',
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        striker: 'P1',
        nonStriker: 'P2',
        bowler: 'B1',
        battingTeam: 'Team A',
        bowlingTeam: 'Team B',
        commentary: null,
        createdAt: new Date().toISOString(),
      },
      {
        id: 2,
        matchId: 'demo',
        seq: 2,
        cycle: 1,
        innings: 1,
        over: 0,
        ballInOver: 1,
        legalBall: true,
        batsmanRuns: 4,
        extraRuns: 0,
        totalRuns: 4,
        extraType: null,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        striker: 'P1',
        nonStriker: 'P2',
        bowler: 'B1',
        battingTeam: 'Team A',
        bowlingTeam: 'Team B',
        commentary: null,
        createdAt: new Date().toISOString(),
      },
    ];

    const sc = computeScorecard(mockMatch, balls, 2);
    assert.equal(sc.currentInningsScore.runs, 5);
    assert.equal(sc.currentInningsScore.legalBalls, 1);
    assert.equal(sc.currentInningsScore.overs, '0.1');
    assert.equal(sc.currentInningsScore.runRate, '30.00');
  });

  it('moderates abusive chat and allows clean cheers', async () => {
    const clean = await moderateChatMessage('What a six by Suryakumar!');
    assert.equal(clean.allowed, true);

    const abusive = await moderateChatMessage('You are a fucking idiot');
    assert.equal(abusive.allowed, false);
  });
});
