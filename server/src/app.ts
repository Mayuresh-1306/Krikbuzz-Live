import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KrikbuzzDB } from './db.js';
import type { PubSubBus } from './pubsub.js';
import type { MatchSimulator, CustomDeliveryInput } from './simulator.js';
import {
  createAuthMiddlewares,
  hashPassword,
  signToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './auth.js';
import {
  computeScorecard,
  isOverLocked,
  isValidBucket,
} from './cricket.js';
import { answerMatchQuestion, moderateChatMessage } from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface AppDependencies {
  db: KrikbuzzDB;
  pubsub: PubSubBus;
  simulator: MatchSimulator;
}

export function createApp({ db, pubsub, simulator }: AppDependencies) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const { requireAuth, requireAdmin } = createAuthMiddlewares(db);

  // Sliding-window chat rate limiter: max 5 messages per 10 seconds per user
  const chatTimestamps = new Map<number, number[]>();

  // ---- Health ----
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', pubsub: pubsub.mode });
  });

  // ---- Auth (M1) ----
  app.post('/api/auth/signup', (req, res) => {
    const { email, password, name } = req.body ?? {};
    if (
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 4 ||
      typeof name !== 'string' ||
      !name.trim()
    ) {
      res.status(400).json({
        error: 'Valid email, name, and password (min 4 chars) are required.',
      });
      return;
    }

    const existing = db.getUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    // Server always assigns 'fan' role on public signup
    const user = db.createUser(email, hashPassword(password), name.trim(), 'fan');
    const token = signToken(user);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const userRow = db.getUserByEmail(email);
    if (!userRow || !verifyPassword(password, userRow.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      createdAt: userRow.createdAt,
    };
    const token = signToken(user);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // ---- Matches & Live Feed (M2, M3) ----
  app.get('/api/matches', (_req, res) => {
    const matches = db.listMatches().map((m) => {
      const cycleBalls = db.getCycleBalls(m.id, m.currentCycle);
      const latestSeq = db.getLatestSeq(m.id);
      const scorecard = computeScorecard(m, cycleBalls, latestSeq);
      return {
        ...m,
        latestSeq,
        currentScore: scorecard.currentInningsScore,
      };
    });
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = db.getMatch(String(req.params.id));
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const cycleBalls = db.getCycleBalls(match.id, match.currentCycle);
    const latestSeq = db.getLatestSeq(match.id);
    const scorecard = computeScorecard(match, cycleBalls, latestSeq);
    const summaries = db.getInningsSummaries(match.id, match.currentCycle);
    const chat = db.getRecentChat(match.id, 50);
    const leaderboard = db.getLeaderboard(match.id);
    res.json({
      scorecard,
      summaries,
      chat,
      leaderboard,
      simulatorRunning: simulator.isLoopRunning(),
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const rawSince = req.query.since;
    const since =
      typeof rawSince === 'string' && rawSince !== ''
        ? Math.max(0, Math.floor(Number(rawSince) || 0))
        : 0;
    const balls = db.getBallsSince(match.id, since);
    res.json({ balls });
  });

  // ---- Predictions & Leaderboard (M4) ----
  app.post(
    '/api/matches/:id/predictions',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const match = db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      if (match.status === 'completed') {
        res.status(409).json({ error: 'Match is completed; wait for next cycle.' });
        return;
      }

      const { innings, over, bucket } = req.body ?? {};
      const parsedInnings = Number(innings);
      const parsedOver = Number(over);

      if (!Number.isInteger(parsedInnings) || (parsedInnings !== 1 && parsedInnings !== 2)) {
        res.status(400).json({ error: 'innings must be 1 or 2' });
        return;
      }
      if (!Number.isInteger(parsedOver)) {
        res.status(400).json({ error: 'over must be an integer' });
        return;
      }
      if (typeof bucket !== 'string' || !isValidBucket(bucket)) {
        res.status(400).json({ error: 'bucket must be "0-5", "6-10", or "11+"' });
        return;
      }

      const cycleBalls = db.getCycleBalls(match.id, match.currentCycle);
      const innBalls = cycleBalls.filter((b) => b.innings === match.currentInnings);

      const lockCheck = isOverLocked(
        match.currentInnings,
        innBalls,
        parsedInnings,
        parsedOver,
        match.oversPerInnings
      );
      if (lockCheck.locked) {
        res.status(409).json({ error: lockCheck.reason || 'Over is locked' });
        return;
      }

      try {
        const prediction = db.createPrediction(
          match.id,
          match.currentCycle,
          req.user!.id,
          parsedInnings,
          parsedOver,
          bucket
        );
        res.status(201).json({ prediction });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('UNIQUE')) {
          res.status(409).json({
            error: `You have already submitted a prediction for Innings ${parsedInnings}, Over ${parsedOver + 1}.`,
          });
          return;
        }
        throw err;
      }
    }
  );

  app.get(
    '/api/matches/:id/predictions/me',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const match = db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const predictions = db.getUserPredictions(
        match.id,
        match.currentCycle,
        req.user!.id
      );
      res.json({ predictions });
    }
  );

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const leaderboard = db.getLeaderboard(match.id);
    res.json({ leaderboard });
  });

  // ---- Fan Chat (M5) ----
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const messages = db.getRecentChat(match.id, 50);
    res.json({ messages });
  });

  app.post(
    '/api/matches/:id/chat',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const match = db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const { text } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Chat text is required' });
        return;
      }

      // Rate limit: 5 messages per 10 seconds
      const userId = req.user!.id;
      const now = Date.now();
      const windowStart = now - 10_000;
      const recent = (chatTimestamps.get(userId) ?? []).filter(
        (ts) => ts > windowStart
      );
      if (recent.length >= 5) {
        chatTimestamps.set(userId, recent);
        res.status(429).json({
          error: 'Rate limit exceeded: max 5 messages per 10 seconds.',
        });
        return;
      }

      // AI Moderation -> HTTP 422 on abuse
      const moderation = await moderateChatMessage(text);
      if (!moderation.allowed) {
        res.status(422).json({
          error: moderation.reason || 'Message blocked by AI moderation.',
        });
        return;
      }

      recent.push(now);
      chatTimestamps.set(userId, recent);

      const message = db.insertChatMessage(
        match.id,
        userId,
        req.user!.name,
        req.user!.role,
        text.trim()
      );

      await pubsub.publish(match.id, {
        type: 'chat',
        matchId: match.id,
        message,
      });

      res.status(201).json({ message });
    }
  );

  // ---- Ask the Match (M6b) ----
  app.post('/api/matches/:id/ask', async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const { question } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'question is required' });
      return;
    }

    const cycleBalls = db.getCycleBalls(match.id, match.currentCycle);
    const latestSeq = db.getLatestSeq(match.id);
    const scorecard = computeScorecard(match, cycleBalls, latestSeq);

    const answer = await answerMatchQuestion(question, scorecard, cycleBalls);
    res.json({ answer });
  });

  // ---- Admin Simulator Control (M1, M2) ----
  app.post(
    '/api/matches/:id/simulate',
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const match = db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const { action, customBall } = (req.body ?? {}) as {
        action?: 'step' | 'start' | 'pause';
        customBall?: CustomDeliveryInput;
      };

      if (action === 'pause') {
        simulator.stopDemoLoop();
        res.json({ status: 'paused', simulatorRunning: false });
        return;
      }

      if (action === 'start') {
        const intervalMs = Number(process.env.SIM_INTERVAL_MS || 2500);
        simulator.startDemoLoop(intervalMs);
        res.json({ status: 'running', simulatorRunning: true });
        return;
      }

      const ball = await simulator.stepMatch(match.id, customBall);
      const updatedMatch = db.getMatch(match.id)!;
      const cycleBalls = db.getCycleBalls(match.id, updatedMatch.currentCycle);
      const scorecard = computeScorecard(
        updatedMatch,
        cycleBalls,
        db.getLatestSeq(match.id)
      );
      res.json({ ball, scorecard, simulatorRunning: simulator.isLoopRunning() });
    }
  );

  // ---- Serve built React PWA client in production ----
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(
      express.static(clientDist, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/ws') ||
        req.path.startsWith('/assets/')
      ) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}
