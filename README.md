# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, real-time cricket match centre built with **Node.js (Express + TypeScript + `ws` + `node:sqlite`)** and **React (Vite + PWA)**.

## Features Implemented
- **Auth & Roles (M1)**: `POST /api/auth/signup` and `POST /api/auth/login` with `scrypt` password hashing and JWT Bearer tokens. Server-enforced `fan` and `admin` roles (`POST /api/matches/:id/simulate` is admin-only).
- **Live Sequenced Feed & Scorecard (M2)**: Every delivery has a monotonically increasing `seq`. Scoreboard computes runs, wickets, overs (legal balls only; wides/no-balls add runs without incrementing overs), and run rate. Always-live `demo` match simulator emits a ball every 2.5s and loops forever.
- **Sub-second WebSocket Hub & Reconnect Replay (M3)**: `/ws?matchId=<id>&since=<seq>` fans out every ball in <1s. Reconnecting clients send `since=<lastSeq>` and receive all missed balls in exact `seq` order before live frames.
- **Over Predictions & Leaderboard (M4)**: Fans predict `0-5`, `6-10`, or `11+` runs before an over starts. Locked on first ball, 1 prediction per fan per over (`UNIQUE` DB constraint + server check), auto-scored on over completion (`10` exact, `3` adjacent).
- **Moderated Fan Chat (M5)**: Real-time chat with sliding-window rate limiting (`5` messages per `10s`, HTTP `429`) and AI + rule-based abuse moderation (HTTP `422`).
- **Grounded AI Features (M6 & G2)**:
  - Non-blocking 1-line AI ball commentary generated from ball data only.
  - "Ask the Match" Q&A grounded strictly in stored match stats; refuses off-topic/unanswerable queries without inventing numbers.
  - AI Innings Summary with 3 highlights when an innings ends (G2).
- **Multi-Instance Redis Pub/Sub (G1)**: Optional `REDIS_URL` switches the pub/sub bus from in-memory to Redis (`docker-compose.yml` runs 2 app instances behind Nginx + Redis).
- **Bonus Features (+30)**:
  - **Offline PWA Scorecard**: Service Worker (`sw.js`) + `localStorage` caches the app shell and latest scorecard.
  - **Wicket Push Notifications**: Browser/SW notifications on wickets.
  - **Voice "Ask the Match"**: Web Speech API mic input + optional speech synthesis output.

## Quick Start (Local)
```bash
cp .env.example .env
npm install
npm run build
npm start
```
Open `http://localhost:4000` (or `npm run dev` for Vite HMR on `5173` + API on `4000`).

Default seeded admin credentials: `admin@krikbuzz.live` / `admin123`.

## Running Tests
```bash
npm run test:unit
npm run test:contract
```

## Walkthrough Notes
1. **How a reconnecting fan gets missed balls**: The client tracks `lastSeq` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. The server registers the socket in `syncing` mode (buffering any incoming live balls), queries `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`, streams all missed balls, then drains the buffer deduplicating by `seq <= lastSentSeq` before switching to live streaming.
2. **How we stop the AI from inventing stats**: For "Ask the Match", the server computes exact batting/bowling/innings aggregates from SQLite `balls` and passes only that verified JSON to the LLM with strict refusal instructions (plus a deterministic stats fallback when offline/no API key).
3. **What breaks first at 100,000 fans**: Single-node SQLite write locks and single-process WebSocket memory/file descriptors (`ulimit`) break first. Scaling to 100k+ requires: horizontal WebSocket fan-out nodes behind an L7 load balancer with Redis Pub/Sub (or NATS/Kafka), PostgreSQL with read replicas for historical `since` replay, and caching `/api/matches/:id/balls` & `/leaderboard` in Redis.
