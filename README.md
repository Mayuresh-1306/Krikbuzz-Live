# Krikbuzz Live

Real-time cricket match centre with sub-second WebSocket score updates, sequenced ball replay on reconnect, over predictions with a live leaderboard, rate-limited & AI-moderated fan chat, and grounded match Q&A.

Live Demo: https://krikbuzz-live-0loc.onrender.com/

## Quick Setup
```bash
cp .env.example .env
npm install
npm run build
npm start
```
Open `http://localhost:4000` (or `npm run dev` for Vite HMR on `5173` + API on `4000`).

### Run Tests
```bash
npm run test:unit
npm run test:contract
```

## Environment Variables (`.env.example`)
See [`.env.example`](.env.example):
- `PORT` (default `4000`), `JWT_SECRET`, `DB_PATH` (default `./data/krikbuzz.db`)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`
- `SIM_INTERVAL_MS` (default `2500`), `SIM_AUTO_START` (`true`)
- `REDIS_URL` (optional, enables Redis pub/sub across multiple instances)
- `LLM_PROVIDER` (`gemini` | `groq` | `openrouter` | `openai`), `LLM_API_KEY`, `LLM_MODEL`

## Test Logins
- **Admin**: `admin@krikbuzz.live` / `admin123` (seeded automatically on startup; unlocks `POST /api/matches/:id/simulate`)
- **Fan**: Create any account via `Sign In` → `Create Account` (`POST /api/auth/signup`), which always assigns the `fan` role server-side.

## Feature Status
| Area | Status | Notes |
| --- | --- | --- |
| M1 Auth & Roles | Done | `scrypt` password hashing, JWT Bearer auth, server-enforced `fan` & `admin` roles |
| M2 Live Feed & Scorecard | Done | Monotonic `seq`, legal-ball-only overs, RR, always-live `demo` simulator |
| M3 Realtime & Replay | Done | `/ws?matchId=<id>&since=<seq>` fan-out <1s, ordered reconnect replay |
| M4 Predictions & Leaderboard | Done | `0-5`, `6-10`, `11+`, locked on over start, 10/3/0 scoring, DB `UNIQUE` guard |
| M5 Fan Chat | Done | Realtime broadcast, 5 msgs / 10s rate limit (`429`), abuse moderation (`422`) |
| M6 AI Commentary & Ask | Done | Non-blocking 1-line ball commentary, stats-grounded Q&A with refusals |
| M7 Product Quality | Done | Multi-page PC & mobile UI, loading/error/empty states, `aria-live` |
| G1 Redis Pub/Sub Scaling | Done | `REDIS_URL` + `docker-compose.yml` (2 app instances + Redis + Nginx) |
| G2 AI Innings Summary | Done | 3-highlight summary generated and broadcast at innings end |
| Bonus: Offline PWA | Done | Service Worker (`sw.js`) + `localStorage` scorecard cache |
| Bonus: Wicket Push Alerts | Done | Browser/SW notifications on wickets |
| Bonus: Voice Ask | Done | Web Speech API mic input & speech synthesis output |

## AI Usage Log
- **Where AI is used in the app**:
  1. **Ball Commentary (`server/src/ai.ts`)**: Generates 1-line commentary asynchronously from the single ball's JSON facts only, never blocking the WebSocket ball broadcast.
  2. **Chat Moderation (`server/src/ai.ts`)**: Screens fan chat messages alongside deterministic abuse rules and returns HTTP `422` for toxic/abusive text.
  3. **Ask the Match (`server/src/ai.ts`)**: Computes exact batting/bowling/innings aggregates from SQLite `balls` and passes only that verified JSON to the LLM with strict refusal rules for off-topic or unanswerable questions.
  4. **Innings Highlights (`server/src/ai.ts`)**: Summarizes each completed innings into 3 grounded highlights.
- **Development**: Built with AI coding assistance for scaffolding, TypeScript refactoring, and test generation; all logic, API contracts, and 50-client realtime tests were verified locally.
