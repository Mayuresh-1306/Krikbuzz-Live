import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { KrikbuzzDB } from '../server/src/db.js';
import { seedAdminUser } from '../server/src/auth.js';
import { createPubSubBus } from '../server/src/pubsub.js';
import { MatchSimulator } from '../server/src/simulator.js';
import { WsHub } from '../server/src/wsHub.js';
import { createApp } from '../server/src/app.js';

let baseUrl = '';
let wsBaseUrl = '';
let shutdown: () => Promise<void>;

async function apiJson(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

function connectWs(
  url: string
): Promise<{ ws: WebSocket; messages: Array<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

describe('Krikbuzz Live Contract & 50-Client Realtime Tests', () => {
  before(async () => {
    process.env.ADMIN_EMAIL = 'admin@krikbuzz.live';
    process.env.ADMIN_PASSWORD = 'admin123';
    const db = new KrikbuzzDB(':memory:');
    seedAdminUser(db);
    const pubsub = await createPubSubBus();
    const simulator = new MatchSimulator(db, pubsub);
    const app = createApp({ db, pubsub, simulator });
    const server = http.createServer(app);
    const wsHub = new WsHub(server, db, pubsub);

    await new Promise<void>((resolve) => {
      server.listen(0, () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 4000;
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;

    shutdown = async () => {
      simulator.stopDemoLoop();
      wsHub.close();
      await pubsub.close();
      server.close();
    };
  });

  after(async () => {
    await shutdown();
  });

  it('satisfies health, auth, and admin role enforcement', async () => {
    const health = await apiJson('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    const signup = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'fan1@test.com',
        password: 'password123',
        name: 'Fan One',
      }),
    });
    assert.equal(signup.status, 201);
    assert.ok(typeof signup.data.token === 'string');
    assert.equal((signup.data.user as Record<string, unknown>).role, 'fan');

    const fanToken = signup.data.token as string;

    // Unauthenticated simulate -> 401
    const unauthSim = await apiJson('/api/matches/demo/simulate', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(unauthSim.status, 401);

    // Fan simulate -> 403
    const fanSim = await apiJson(
      '/api/matches/demo/simulate',
      { method: 'POST', body: JSON.stringify({}) },
      fanToken
    );
    assert.equal(fanSim.status, 403);

    // Admin login & simulate -> 200
    const adminLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'admin@krikbuzz.live',
        password: 'admin123',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token as string;

    const adminSim = await apiJson(
      '/api/matches/demo/simulate',
      { method: 'POST', body: JSON.stringify({ customBall: { batsmanRuns: 4 } }) },
      adminToken
    );
    assert.equal(adminSim.status, 200);
    assert.equal((adminSim.data.ball as Record<string, unknown>).seq, 1);

    const ballsRes = await apiJson('/api/matches/demo/balls?since=0');
    assert.equal(ballsRes.status, 200);
    assert.equal((ballsRes.data.balls as unknown[]).length, 1);
  });

  it('fans out every ball to 50 concurrent WebSocket clients within 1s and replays missed balls on reconnect', async () => {
    const adminLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'admin@krikbuzz.live',
        password: 'admin123',
      }),
    });
    const adminToken = adminLogin.data.token as string;

    // Connect 50 clients
    const clients = await Promise.all(
      Array.from({ length: 50 }, () =>
        connectWs(`${wsBaseUrl}/ws?matchId=demo&since=1`)
      )
    );

    const start = Date.now();
    await apiJson(
      '/api/matches/demo/simulate',
      { method: 'POST', body: JSON.stringify({ customBall: { batsmanRuns: 6 } }) },
      adminToken
    );

    // Wait for all 50 clients to receive seq=2
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Timed out waiting for 50 clients within 1s')),
        1000
      );
      const check = () => {
        const allGotIt = clients.every((c) =>
          c.messages.some((m) => m.type === 'ball' && m.seq === 2)
        );
        if (allGotIt) {
          clearTimeout(timeout);
          resolve();
        } else {
          setTimeout(check, 15);
        }
      };
      check();
    });
    const elapsed = Date.now() - start;
    assert.ok(elapsed <= 1000, `Expected <= 1000ms, got ${elapsed}ms`);

    // Disconnect client 0 at seq=2, simulate 3 more balls (seq 3, 4, 5)
    clients[0].ws.close();
    for (let i = 0; i < 3; i++) {
      await apiJson(
        '/api/matches/demo/simulate',
        { method: 'POST', body: JSON.stringify({ customBall: { batsmanRuns: 1 } }) },
        adminToken
      );
    }

    // Reconnect client 0 with since=2
    const reconnected = await connectWs(`${wsBaseUrl}/ws?matchId=demo&since=2`);
    await new Promise((r) => setTimeout(r, 80));

    const replayedSeqs = reconnected.messages
      .filter((m) => m.type === 'ball')
      .map((m) => Number(m.seq));
    assert.deepEqual(replayedSeqs, [3, 4, 5]);

    reconnected.ws.close();
    for (const c of clients) c.ws.close();
  });

  it('enforces prediction locking, no duplicates, scoring, chat moderation/rate-limit, and grounded Ask', async () => {
    const login = await apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'fan1@test.com',
        password: 'password123',
      }),
    });
    const fanToken = login.data.token as string;

    // Over 0 is already started -> 409
    const lockedPred = await apiJson(
      '/api/matches/demo/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }) },
      fanToken
    );
    assert.equal(lockedPred.status, 409);

    // Over 1 is open -> 201
    const okPred = await apiJson(
      '/api/matches/demo/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }) },
      fanToken
    );
    assert.equal(okPred.status, 201);

    // Duplicate prediction -> 409
    const dupPred = await apiJson(
      '/api/matches/demo/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }) },
      fanToken
    );
    assert.equal(dupPred.status, 409);

    // Chat moderation -> 422
    const abused = await apiJson(
      '/api/matches/demo/chat',
      { method: 'POST', body: JSON.stringify({ text: 'You are a fucking moron' }) },
      fanToken
    );
    assert.equal(abused.status, 422);

    // Chat rate limit: 5 allowed, 6th -> 429
    for (let i = 0; i < 5; i++) {
      const ok = await apiJson(
        '/api/matches/demo/chat',
        { method: 'POST', body: JSON.stringify({ text: `Go team! #${i}` }) },
        fanToken
      );
      assert.equal(ok.status, 201);
    }
    const limited = await apiJson(
      '/api/matches/demo/chat',
      { method: 'POST', body: JSON.stringify({ text: '6th message' }) },
      fanToken
    );
    assert.equal(limited.status, 429);

    // Ask the match: grounded answer + refusal for out-of-scope
    const askScorer = await apiJson('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(askScorer.status, 200);
    assert.ok(String(askScorer.data.answer).includes('runs'));

    const askOffTopic = await apiJson('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the weather in Tokyo?' }),
    });
    assert.equal(askOffTopic.status, 200);
    assert.ok(String(askOffTopic.data.answer).toLowerCase().includes('only answer'));
  });
});
