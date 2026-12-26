import type { IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { Server as HttpServer } from 'node:http';
import type { KrikbuzzDB } from './db.js';
import type { PubSubBus } from './pubsub.js';
import { computeScorecard } from './cricket.js';
import type { BallEvent } from './types.js';

interface TrackedClient {
  ws: WebSocket;
  matchId: string;
  syncing: boolean;
  lastSentSeq: number;
  buffer: Array<Record<string, unknown>>;
}

export class WsHub {
  private wss: WebSocketServer;
  private clients = new Set<TrackedClient>();

  constructor(
    server: HttpServer,
    private db: KrikbuzzDB,
    private pubsub: PubSubBus
  ) {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      this.handleConnection(ws, req);
    });

    this.pubsub.subscribe(({ matchId, payload }) => {
      this.fanOut(matchId, payload);
    });
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Number(sinceParam) : NaN;
    const sinceSeq = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    const match = this.db.getMatch(matchId);
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', message: `Match ${matchId} not found` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const client: TrackedClient = {
      ws,
      matchId,
      syncing: true,
      lastSentSeq: sinceSeq,
      buffer: [],
    };
    this.clients.add(client);

    ws.on('close', () => {
      this.clients.delete(client);
    });

    ws.on('error', () => {
      this.clients.delete(client);
    });

    // Replay missed balls in order before live ones
    try {
      let missedBalls: BallEvent[];
      if (hasSince) {
        missedBalls = this.db.getBallsSince(matchId, sinceSeq);
      } else {
        // Fresh client without `since`: send current cycle balls (or last 30)
        const cycleBalls = this.db.getCycleBalls(matchId, match.currentCycle);
        missedBalls = cycleBalls.slice(-30);
      }

      for (const ball of missedBalls) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (ball.seq > client.lastSentSeq) {
          ws.send(JSON.stringify({ type: 'ball', ...ball }));
          client.lastSentSeq = ball.seq;
        }
      }

      // Send current match scorecard snapshot
      if (ws.readyState === WebSocket.OPEN) {
        const cycleBalls = this.db.getCycleBalls(matchId, match.currentCycle);
        const latestSeq = this.db.getLatestSeq(matchId);
        const scorecard = computeScorecard(match, cycleBalls, latestSeq);
        ws.send(JSON.stringify({ type: 'match_state', scorecard }));
      }

      // Drain any live events buffered during sync, preserving order & deduplicating
      client.buffer.sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
      for (const msg of client.buffer) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (msg.type === 'ball') {
          const seq = Number(msg.seq ?? 0);
          if (seq > client.lastSentSeq) {
            ws.send(JSON.stringify(msg));
            client.lastSentSeq = seq;
          }
        } else {
          ws.send(JSON.stringify(msg));
        }
      }
    } finally {
      client.buffer = [];
      client.syncing = false;
    }
  }

  private fanOut(matchId: string, payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(payload);
    for (const client of this.clients) {
      if (client.matchId !== matchId) continue;
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.syncing) {
        client.buffer.push(payload);
        continue;
      }

      if (payload.type === 'ball') {
        const seq = Number(payload.seq ?? 0);
        if (seq <= client.lastSentSeq) continue;
        client.lastSentSeq = seq;
      }

      client.ws.send(serialized);
    }
  }

  getClientCount(matchId?: string): number {
    if (!matchId) return this.clients.size;
    let count = 0;
    for (const c of this.clients) {
      if (c.matchId === matchId) count += 1;
    }
    return count;
  }

  close(): void {
    this.wss.close();
  }
}
