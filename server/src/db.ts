import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchInfo,
  PredictionBucket,
  PredictionRecord,
  TeamInfo,
  User,
  UserRole,
  UserRow,
} from './types.js';

export class KrikbuzzDB {
  public db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = DELETE;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDemoMatch();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'fan',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        venue TEXT NOT NULL,
        format TEXT NOT NULL,
        overs_per_innings INTEGER NOT NULL,
        status TEXT NOT NULL,
        team_a_json TEXT NOT NULL,
        team_b_json TEXT NOT NULL,
        current_cycle INTEGER NOT NULL DEFAULT 1,
        current_innings INTEGER NOT NULL DEFAULT 1,
        target INTEGER,
        result_text TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        legal_ball INTEGER NOT NULL,
        batsman_runs INTEGER NOT NULL,
        extra_runs INTEGER NOT NULL,
        total_runs INTEGER NOT NULL,
        extra_type TEXT,
        is_wicket INTEGER NOT NULL,
        wicket_type TEXT,
        dismissed_player TEXT,
        striker TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        batting_team TEXT NOT NULL,
        bowling_team TEXT NOT NULL,
        commentary TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS predictions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL,
        points INTEGER,
        actual_runs INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, user_id, innings, over_num)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match ON chat_messages(match_id, id DESC);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        runs INTEGER NOT NULL,
        wickets INTEGER NOT NULL,
        overs TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, innings)
      );
    `);
  }

  private seedDemoMatch(): void {
    const existing = this.getMatch('demo');
    if (existing) return;

    const teamA: TeamInfo = {
      name: 'Mumbai Mavericks',
      shortName: 'MUM',
      color: '#0ea5e9',
      players: [
        'Rohit Verma',
        'Ishan Gill',
        'Suryakumar Yadav',
        'Tilak Nair',
        'Hardik Pandya',
        'Tim David',
        'Nehal Wadhera',
        'Piyush Chawla',
        'Jasprit Bumrah',
        'Gerald Coetzee',
        'Akash Madhwal',
      ],
    };

    const teamB: TeamInfo = {
      name: 'Bengaluru Challengers',
      shortName: 'BLR',
      color: '#ef4444',
      players: [
        'Virat Sharma',
        'Faf Du Plessis',
        'Rajat Patidar',
        'Glenn Maxwell',
        'Cameron Green',
        'Dinesh Karthik',
        'Mahipal Lomror',
        'Karn Sharma',
        'Mohammed Siraj',
        'Yash Dayal',
        'Lockie Ferguson',
      ],
    };

    this.db
      .prepare(
        `INSERT INTO matches (
          id, title, venue, format, overs_per_innings, status,
          team_a_json, team_b_json, current_cycle, current_innings,
          target, result_text, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'demo',
        'Mumbai Mavericks vs Bengaluru Challengers',
        'Wankhede Stadium, Mumbai',
        'T5 Blitz (5 Overs)',
        5,
        'live',
        JSON.stringify(teamA),
        JSON.stringify(teamB),
        1,
        1,
        null,
        null,
        new Date().toISOString()
      );
  }

  // ---- Users ----
  createUser(
    email: string,
    passwordHash: string,
    name: string,
    role: UserRole = 'fan'
  ): User {
    const createdAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(email.toLowerCase(), passwordHash, name, role, createdAt);
    return {
      id: Number(res.lastInsertRowid),
      email: email.toLowerCase(),
      name,
      role,
      createdAt,
    };
  }

  getUserByEmail(email: string): UserRow | null {
    const row = this.db
      .prepare(
        `SELECT id, email, password_hash, name, role, created_at FROM users WHERE email = ?`
      )
      .get(email.toLowerCase()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      email: String(row.email),
      passwordHash: String(row.password_hash),
      name: String(row.name),
      role: row.role as UserRole,
      createdAt: String(row.created_at),
    };
  }

  getUserById(id: number): User | null {
    const row = this.db
      .prepare(`SELECT id, email, name, role, created_at FROM users WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as UserRole,
      createdAt: String(row.created_at),
    };
  }

  // ---- Matches ----
  listMatches(): MatchInfo[] {
    const rows = this.db
      .prepare(`SELECT * FROM matches ORDER BY created_at ASC`)
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapMatchRow(r));
  }

  getMatch(id: string): MatchInfo | null {
    const row = this.db
      .prepare(`SELECT * FROM matches WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapMatchRow(row) : null;
  }

  updateMatchState(
    matchId: string,
    updates: {
      status?: MatchInfo['status'];
      currentCycle?: number;
      currentInnings?: number;
      target?: number | null;
      resultText?: string | null;
    }
  ): void {
    const current = this.getMatch(matchId);
    if (!current) return;
    this.db
      .prepare(
        `UPDATE matches
         SET status = ?, current_cycle = ?, current_innings = ?, target = ?, result_text = ?
         WHERE id = ?`
      )
      .run(
        updates.status ?? current.status,
        updates.currentCycle ?? current.currentCycle,
        updates.currentInnings ?? current.currentInnings,
        updates.target !== undefined ? updates.target : current.target,
        updates.resultText !== undefined ? updates.resultText : current.resultText,
        matchId
      );
  }

  private mapMatchRow(r: Record<string, unknown>): MatchInfo {
    return {
      id: String(r.id),
      title: String(r.title),
      venue: String(r.venue),
      format: String(r.format),
      oversPerInnings: Number(r.overs_per_innings),
      status: r.status as MatchInfo['status'],
      teamA: JSON.parse(String(r.team_a_json)) as TeamInfo,
      teamB: JSON.parse(String(r.team_b_json)) as TeamInfo,
      currentCycle: Number(r.current_cycle),
      currentInnings: Number(r.current_innings),
      target: r.target === null || r.target === undefined ? null : Number(r.target),
      resultText:
        r.result_text === null || r.result_text === undefined
          ? null
          : String(r.result_text),
      createdAt: String(r.created_at),
    };
  }

  // ---- Balls ----
  getLatestSeq(matchId: string): number {
    const row = this.db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?`)
      .get(matchId) as { max_seq: number };
    return Number(row.max_seq);
  }

  insertBall(ball: Omit<BallEvent, 'id'>): BallEvent {
    const res = this.db
      .prepare(
        `INSERT INTO balls (
          match_id, seq, cycle, innings, over_num, ball_in_over, legal_ball,
          batsman_runs, extra_runs, total_runs, extra_type, is_wicket,
          wicket_type, dismissed_player, striker, non_striker, bowler,
          batting_team, bowling_team, commentary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ball.matchId,
        ball.seq,
        ball.cycle,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.legalBall ? 1 : 0,
        ball.batsmanRuns,
        ball.extraRuns,
        ball.totalRuns,
        ball.extraType,
        ball.isWicket ? 1 : 0,
        ball.wicketType,
        ball.dismissedPlayer,
        ball.striker,
        ball.nonStriker,
        ball.bowler,
        ball.battingTeam,
        ball.bowlingTeam,
        ball.commentary,
        ball.createdAt
      );
    return { id: Number(res.lastInsertRowid), ...ball };
  }

  updateBallCommentary(matchId: string, seq: number, commentary: string): void {
    this.db
      .prepare(`UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?`)
      .run(commentary, matchId, seq);
  }

  getBallsSince(matchId: string, sinceSeq: number): BallEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`
      )
      .all(matchId, sinceSeq) as Record<string, unknown>[];
    return rows.map((r) => this.mapBallRow(r));
  }

  getCycleBalls(matchId: string, cycle: number): BallEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC`
      )
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map((r) => this.mapBallRow(r));
  }

  private mapBallRow(r: Record<string, unknown>): BallEvent {
    return {
      id: Number(r.id),
      matchId: String(r.match_id),
      seq: Number(r.seq),
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      over: Number(r.over_num),
      ballInOver: Number(r.ball_in_over),
      legalBall: Boolean(r.legal_ball),
      batsmanRuns: Number(r.batsman_runs),
      extraRuns: Number(r.extra_runs),
      totalRuns: Number(r.total_runs),
      extraType: r.extra_type ? (String(r.extra_type) as BallEvent['extraType']) : null,
      isWicket: Boolean(r.is_wicket),
      wicketType: r.wicket_type
        ? (String(r.wicket_type) as BallEvent['wicketType'])
        : null,
      dismissedPlayer: r.dismissed_player ? String(r.dismissed_player) : null,
      striker: String(r.striker),
      nonStriker: String(r.non_striker),
      bowler: String(r.bowler),
      battingTeam: String(r.batting_team),
      bowlingTeam: String(r.bowling_team),
      commentary: r.commentary ? String(r.commentary) : null,
      createdAt: String(r.created_at),
    };
  }

  // ---- Predictions ----
  createPrediction(
    matchId: string,
    cycle: number,
    userId: number,
    innings: number,
    over: number,
    bucket: PredictionBucket
  ): PredictionRecord {
    const createdAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO predictions (match_id, cycle, user_id, innings, over_num, bucket, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(matchId, cycle, userId, innings, over, bucket, createdAt);
    return {
      id: Number(res.lastInsertRowid),
      matchId,
      userId,
      innings,
      over,
      bucket,
      points: null,
      actualRuns: null,
      createdAt,
    };
  }

  getUserPredictions(matchId: string, cycle: number, userId: number): PredictionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND cycle = ? AND user_id = ?
         ORDER BY innings ASC, over_num ASC`
      )
      .all(matchId, cycle, userId) as Record<string, unknown>[];
    return rows.map((r) => this.mapPredictionRow(r));
  }

  getUnscoredPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: number,
    over: number
  ): PredictionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND points IS NULL`
      )
      .all(matchId, cycle, innings, over) as Record<string, unknown>[];
    return rows.map((r) => this.mapPredictionRow(r));
  }

  scorePrediction(id: number, points: number, actualRuns: number): void {
    this.db
      .prepare(`UPDATE predictions SET points = ?, actual_runs = ? WHERE id = ?`)
      .run(points, actualRuns, id);
  }

  getLeaderboard(matchId: string): LeaderboardEntry[] {
    const rows = this.db
      .prepare(
        `SELECT
           u.id AS user_id,
           u.name AS name,
           COALESCE(SUM(p.points), 0) AS points,
           SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
           SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
           COUNT(p.id) AS total_predictions
         FROM predictions p
         JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ?
         GROUP BY u.id, u.name
         ORDER BY points DESC, exact_hits DESC, total_predictions ASC, u.name ASC
         LIMIT 50`
      )
      .all(matchId) as Record<string, unknown>[];

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: Number(r.user_id),
      name: String(r.name),
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
      adjacentHits: Number(r.adjacent_hits),
      totalPredictions: Number(r.total_predictions),
    }));
  }

  private mapPredictionRow(r: Record<string, unknown>): PredictionRecord {
    return {
      id: Number(r.id),
      matchId: String(r.match_id),
      userId: Number(r.user_id),
      innings: Number(r.innings),
      over: Number(r.over_num),
      bucket: String(r.bucket) as PredictionBucket,
      points: r.points === null || r.points === undefined ? null : Number(r.points),
      actualRuns:
        r.actual_runs === null || r.actual_runs === undefined
          ? null
          : Number(r.actual_runs),
      createdAt: String(r.created_at),
    };
  }

  // ---- Chat ----
  insertChatMessage(
    matchId: string,
    userId: number,
    userName: string,
    userRole: UserRole,
    text: string
  ): ChatMessage {
    const createdAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(matchId, userId, userName, userRole, text, createdAt);
    return {
      id: Number(res.lastInsertRowid),
      matchId,
      userId,
      userName,
      userRole,
      text,
      createdAt,
    };
  }

  getRecentChat(matchId: string, limit = 50): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT ?`
      )
      .all(matchId, limit) as Record<string, unknown>[];
    return rows
      .reverse()
      .map((r) => ({
        id: Number(r.id),
        matchId: String(r.match_id),
        userId: Number(r.user_id),
        userName: String(r.user_name),
        userRole: String(r.user_role) as UserRole,
        text: String(r.text),
        createdAt: String(r.created_at),
      }));
  }

  // ---- Innings Summaries (G2) ----
  saveInningsSummary(summary: Omit<InningsSummary, 'id'>): InningsSummary {
    const res = this.db
      .prepare(
        `INSERT OR REPLACE INTO innings_summaries (
          match_id, cycle, innings, batting_team, runs, wickets, overs, highlights_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        summary.matchId,
        summary.cycle,
        summary.innings,
        summary.battingTeam,
        summary.runs,
        summary.wickets,
        summary.overs,
        JSON.stringify(summary.highlights),
        summary.createdAt
      );
    return { id: Number(res.lastInsertRowid), ...summary };
  }

  getInningsSummaries(matchId: string, cycle: number): InningsSummary[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC`
      )
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: String(r.batting_team),
      runs: Number(r.runs),
      wickets: Number(r.wickets),
      overs: String(r.overs),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      createdAt: String(r.created_at),
    }));
  }
}
