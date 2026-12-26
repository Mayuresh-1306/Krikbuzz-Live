# Architecture — Krikbuzz Live

## System Overview
```text
+-------------------+        HTTP / REST         +-----------------------------+
|  React PWA Client | -------------------------> |  Express API                |
|  (PC + Mobile)    |                            |  - Auth (scrypt + JWT)      |
|  - sw.js offline  |        WebSocket /ws       |  - Matches, Predictions     |
|  - Voice Ask      | <========================> |  - Chat (rate limit + mod)  |
+-------------------+   ?matchId=demo&since=seq  |  - Ask (grounded stats Q&A) |
                                                 +--------------+--------------+
                                                                |
                         +--------------------------------------+----------------------+
                         |                                                             |
                         v                                                             v
           +---------------------------+                                 +---------------------------+
           |  SQLite (node:sqlite)     |                                 |  Pub/Sub Bus              |
           |  - users, matches, balls  |                                 |  - In-memory EventEmitter |
           |  - predictions, chat      |                                 |  - Redis (REDIS_URL)      |
           |  - innings_summaries      |                                 +-------------+-------------+
           +---------------------------+                                               |
                         ^                                                             v
                         |                                               +---------------------------+
           +-------------+-------------+                                 |  WsHub (per instance)     |
           |  MatchSimulator (2.5s)    |                                 |  - Replay buffer + dedup  |
           |  - Async AI Commentary    |                                 |  - <1s fan-out to clients |
           +---------------------------+                                 +---------------------------+
```

## Data Model (SQLite)
- `users`: `id`, `email` (UNIQUE), `password_hash`, `name`, `role` (`fan` | `admin`), `created_at`
- `matches`: `id`, `title`, `venue`, `format`, `overs_per_innings`, `status`, `team_a_json`, `team_b_json`, `current_cycle`, `current_innings`, `target`, `result_text`
- `balls`: `id`, `match_id`, `seq` (`UNIQUE(match_id, seq)`), `cycle`, `innings`, `over_num`, `ball_in_over`, `legal_ball`, `batsman_runs`, `extra_runs`, `total_runs`, `extra_type`, `is_wicket`, `wicket_type`, `dismissed_player`, `striker`, `non_striker`, `bowler`, `commentary`, `created_at`
- `predictions`: `id`, `match_id`, `cycle`, `user_id`, `innings`, `over_num`, `bucket` (`0-5` | `6-10` | `11+`), `points`, `actual_runs`, with `UNIQUE(match_id, cycle, user_id, innings, over_num)`
- `chat_messages`: `id`, `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at`
- `innings_summaries`: `id`, `match_id`, `cycle`, `innings`, `batting_team`, `runs`, `wickets`, `overs`, `highlights_json`

## Key Design Decisions & Trade-offs

### 1. Reconnect Replay Without Missed or Duplicate Balls
- **Mechanism**: Every delivery receives a monotonically increasing `seq` per match. On reconnect, the client connects to `/ws?matchId=demo&since=<lastSeq>`.
- **Server Flow**: `WsHub` immediately registers the socket in `syncing` mode (buffering any live deliveries published during sync), queries `balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`, streams all missed balls, then drains the buffer deduplicating by `seq <= lastSentSeq` before switching to direct live streaming.
- **Trade-off**: Using `seq` per match (instead of resetting `seq` when the demo match loops) guarantees clients never see `seq` move backwards across match cycles, while `cycle` isolates each match's scorecard and predictions.

### 2. Non-Blocking AI Commentary & Grounded "Ask the Match"
- **Commentary**: `MatchSimulator` persists and publishes `{ type: "ball", ... }` immediately, then triggers `generateBallCommentary(ball)` asynchronously and publishes `{ type: "commentary", seq, commentary }` once ready. LLM latency never delays the live score.
- **Ask the Match**: `answerMatchQuestion()` computes exact batting, bowling, and innings totals from SQLite `balls` and passes only that verified JSON snapshot to the LLM with explicit refusal rules (plus a deterministic stats fallback when offline or unconfigured).

### 3. Storage & Scaling Trade-offs (What Breaks First at 100,000 Fans)
- **Current Choice**: Embedded `node:sqlite` + single-node Express/WebSocket (with optional `REDIS_URL` pub/sub for 2+ instances in `docker-compose.yml`). Chosen for zero-dependency deployment and fast local/contract testing.
- **What Breaks First at 100k Fans**:
  1. Single-process WebSocket memory & OS file descriptor limits (`ulimit`).
  2. Single-writer SQLite lock contention under high concurrent chat/prediction writes.
  3. Repeated `getBallsSince` / `computeScorecard` reads on reconnect spikes.
- **Next Steps for 100k+**: Move persistence to PostgreSQL with read replicas, cache recent balls and leaderboards in Redis, use Redis-backed rate limiting, and scale stateless WebSocket gateway pods horizontally behind an L7 load balancer using Redis Pub/Sub or NATS.
