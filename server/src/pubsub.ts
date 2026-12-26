import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';

export interface PubSubMessage {
  matchId: string;
  payload: Record<string, unknown>;
}

export interface PubSubBus {
  publish(matchId: string, payload: Record<string, unknown>): Promise<void>;
  subscribe(handler: (msg: PubSubMessage) => void): void;
  close(): Promise<void>;
  mode: 'memory' | 'redis';
}

const CHANNEL = 'krikbuzz:events';

export async function createPubSubBus(redisUrl?: string): Promise<PubSubBus> {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);

  if (!redisUrl) {
    return {
      mode: 'memory',
      async publish(matchId, payload) {
        emitter.emit('message', { matchId, payload });
      },
      subscribe(handler) {
        emitter.on('message', handler);
      },
      async close() {
        emitter.removeAllListeners();
      },
    };
  }

  const pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });

  await sub.subscribe(CHANNEL);
  sub.on('message', (_channel: string, raw: string) => {
    try {
      const parsed = JSON.parse(raw) as PubSubMessage;
      emitter.emit('message', parsed);
    } catch {
      // Ignore malformed pubsub payload
    }
  });

  return {
    mode: 'redis',
    async publish(matchId, payload) {
      await pub.publish(CHANNEL, JSON.stringify({ matchId, payload }));
    },
    subscribe(handler) {
      emitter.on('message', handler);
    },
    async close() {
      emitter.removeAllListeners();
      await Promise.allSettled([sub.quit(), pub.quit()]);
    },
  };
}
