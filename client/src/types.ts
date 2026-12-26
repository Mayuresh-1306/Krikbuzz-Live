export type UserRole = 'fan' | 'admin';

export interface User {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface BallEvent {
  id: number;
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  batsmanRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  commentary: string | null;
  createdAt: string;
}

export interface InningsScore {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  extras: number;
}

export interface BatsmanStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: string;
}

export interface MatchInfo {
  id: string;
  title: string;
  venue: string;
  format: string;
  oversPerInnings: number;
  status: 'live' | 'innings_break' | 'completed';
  teamA: { name: string; shortName: string; color: string; players: string[] };
  teamB: { name: string; shortName: string; color: string; players: string[] };
  currentCycle: number;
  currentInnings: number;
  target: number | null;
  resultText: string | null;
}

export interface MatchScorecard {
  match: MatchInfo;
  latestSeq: number;
  inningsScores: InningsScore[];
  currentInningsScore: InningsScore;
  currentOver: number;
  legalBallsInCurrentOver: number;
  currentOverBalls: BallEvent[];
  striker: BatsmanStat | null;
  nonStriker: BatsmanStat | null;
  currentBowler: BowlerStat | null;
  battingCard: Record<number, BatsmanStat[]>;
  bowlingCard: Record<number, BowlerStat[]>;
  recentBalls: BallEvent[];
}

export interface PredictionRecord {
  id: number;
  matchId: string;
  userId: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  actualRuns: number | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: number;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  id: number;
  matchId: string;
  cycle: number;
  innings: number;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  highlights: string[];
  createdAt: string;
}
