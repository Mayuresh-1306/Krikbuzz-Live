import 'dotenv/config';
import http from 'node:http';
import { KrikbuzzDB } from './db.js';
import { seedAdminUser } from './auth.js';
import { createPubSubBus } from './pubsub.js';
import { MatchSimulator } from './simulator.js';
import { WsHub } from './wsHub.js';
import { createApp } from './app.js';

export async function startServer() {
  const port = Number(process.env.PORT || 4000);
  const dbPath = process.env.DB_PATH || './data/krikbuzz.db';
  const redisUrl = process.env.REDIS_URL;
  const simIntervalMs = Number(process.env.SIM_INTERVAL_MS || 2500);
  const simAutoStart = process.env.SIM_AUTO_START !== 'false';

  const db = new KrikbuzzDB(dbPath);
  seedAdminUser(db);

  const pubsub = await createPubSubBus(redisUrl);
  const simulator = new MatchSimulator(db, pubsub);
  const app = createApp({ db, pubsub, simulator });

  const server = http.createServer(app);
  const wsHub = new WsHub(server, db, pubsub);

  if (simAutoStart) {
    simulator.startDemoLoop(simIntervalMs);
  }

  await new Promise<void>((resolve) => {
    server.listen(port, () => {
      console.log(
        `[Krikbuzz Live] Server listening on http://localhost:${port} (pubsub: ${pubsub.mode}, sim: ${simAutoStart ? `${simIntervalMs}ms` : 'off'})`
      );
      resolve();
    });
  });

  const shutdown = async () => {
    simulator.stopDemoLoop();
    wsHub.close();
    await pubsub.close();
    server.close();
  };

  return { server, app, db, pubsub, simulator, wsHub, shutdown };
}

// Start when executed directly
const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith('index.js') || process.argv[1].endsWith('index.ts'));

if (isMain) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
