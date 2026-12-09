# SyncSpace — Benchmarks

> **Rule:** Record only genuine, reproducible measurements obtained from actual execution. Never invent or extrapolate performance numbers.

## Phase 1 Baseline Benchmark (2026-12-08)

### Environment & Software Versions

- **Host OS:** `Windows_NT 10.0.26300 (x64)`
- **CPU:** `AMD Ryzen 5 5600H with Radeon Graphics x 12`
- **RAM:** `15.34 GB`
- **Node.js:** `v24.8.0`
- **PostgreSQL:** `16-alpine` (Docker container `syncspace-postgres`, port `5432`, DB `syncspace_test`)
- **Redis:** `7-alpine` (Docker container `syncspace-redis`, port `6380`, DB `1`)
- **Backend Mode:** Compiled production build (`node dist/main.js`, `NODE_ENV=production`)
- **Backend Process Working Set:** `172.68 MB` (measured at end of benchmark run)

### Methodology

- **Script:** `node scripts/benchmark-phase1.mjs`
- **Warm-up:** 1 unmeasured `GET /api/v1/auth/me` request after user registration.
- **Database query counts per request (from implemented Prisma calls):**
  - `POST /api/v1/auth/login`: 2 queries (`user.findUnique`, `refreshToken.create`) + Argon2id verification.
  - `GET /api/v1/auth/me`: 1 query (`user.findUnique` in `JwtStrategy.validate`).
  - `POST /api/v1/workspaces`: 1 slug check (`workspace.findUnique`) + 1 `$transaction` (`workspace.create`, `workspaceMember.create`, `activityLog.create`).
  - `GET /api/v1/workspaces`: 2 queries (`user.findUnique` in `JwtStrategy`, `workspaceMember.findMany` with `_count`).
  - `GET /api/v1/workspaces/:id`: 3 queries (`user.findUnique` in `JwtStrategy`, `workspaceMember.findUnique` in `WorkspaceMemberGuard`, `workspace.findUnique` in `WorkspacesService.findOne`).

### Raw Latency Results (ms)

| Workload | Samples | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Mean (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `POST /api/v1/auth/login` (Argon2id) | 15 | 63.72 | 68.80 | 81.26 | 81.26 | 81.26 | 70.09 |
| `GET /api/v1/auth/me` | 50 | 2.19 | 3.18 | 4.56 | 7.23 | 7.23 | 3.35 |
| `POST /api/v1/workspaces` (transactional) | 20 | 9.79 | 11.45 | 14.94 | 21.28 | 21.28 | 12.15 |
| `GET /api/v1/workspaces` | 50 | 5.29 | 6.17 | 8.52 | 19.14 | 19.14 | 6.61 |
| `GET /api/v1/workspaces/:id` (live RBAC) | 50 | 4.21 | 5.27 | 11.00 | 15.98 | 15.98 | 6.38 |
| `GET /api/v1/workspaces/:id` (10 concurrent x 5, per-req) | 50 | 9.25 | 23.19 | 65.79 | 70.00 | 70.00 | 29.60 |
| `GET /api/v1/workspaces/:id` (10 concurrent x 5, batch wall) | 5 | 23.48 | 28.71 | 72.16 | 72.16 | 72.16 | 38.54 |

### Observed Limitations

- Local loopback measurements exclude real WAN/TLS latency.
- `THROTTLE_LIMIT` and `THROTTLE_AUTH_LIMIT` were raised in the benchmark harness so repeated requests from `127.0.0.1` would not trip brute-force rate limits.
- Live PostgreSQL RBAC lookup adds ~2.1 ms median overhead compared to `/auth/me` (`5.27 ms` vs `3.18 ms`) because `WorkspaceMemberGuard` queries PostgreSQL on every request to guarantee immediate role-change enforcement.

---

## Phase 2 Real-Time Collaboration Benchmark (2026-12-08)

### Environment & Software Versions

- **Timestamp:** `2026-12-08T17:31:30.051Z`
- **Host OS:** `Windows_NT 10.0.26300 (x64)`
- **CPU:** `AMD Ryzen 5 5600H with Radeon Graphics x 12`
- **RAM:** `15.34 GB`
- **Node.js:** `v24.8.0`
- **PostgreSQL:** `16-alpine` (`syncspace-postgres`, port `5432`, DB `syncspace_test`)
- **Redis:** `7-alpine` (`syncspace-redis`, port `6380`, DB `1`)
- **Backend Mode:** Compiled production build (`node dist/main.js`, `NODE_ENV=production`)
- **Backend Process Resource Usage (measured at end of 50-editor workload):**
  - Working set (RSS): `219.90 MB`
  - Cumulative process CPU time: `4.41 s`

### Methodology

- **Script:** `node scripts/benchmark-phase2.mjs`
- **Protocol exercised:** Socket.IO `/collaboration` namespace (`ws://127.0.0.1:3001/collaboration`, WebSocket transport), JWT handshake auth, `document:join` state-vector sync, Redis presence registration (`presence:update` / `presence:state`), `document:update` -> durable `document:update-ack` (PostgreSQL `persistQueue` serialization + automatic compaction at 50 uncompacted rows) -> peer broadcast `document:update`, plus populated document reload (`join` on a fresh socket) and `POST /api/v1/documents/:id/versions`.
- **Workloads:**
  - `2`, `5`, and `10` concurrent editors x `5` rounds each (`10`, `25`, `50` total edits per room, `40 ms` delay between rounds).
  - `25` and `50` concurrent editors x `2` rounds each (`50` and `100` total edits per room, `40 ms` delay between rounds).
- **Important latency distinction:** Every `document:update` in SyncSpace persists to PostgreSQL inside a per-document sequential `persistQueue` **before** emitting `document:update-ack` or broadcasting `document:update` to peer editors (see [ADR-007](DECISIONS/ADR-007-document-persistence-durability.md)). Therefore, both `durableAck` and `peerPropagation` include durable PostgreSQL persistence and queue serialization under burst concurrency.

### Raw Latency & Scalability Results

| Editors | Rounds x Editors | Total Edits | Errors / Unacked | Converged / Reload | WS Connect p50 / p95 (ms) | Doc Load p50 / p95 (ms) | Durable Ack p50 / p95 / p99 (ms) | Peer Broadcast p50 / p95 / p99 (ms) | Reload Load (ms) | Version Snapshot Save (ms) | Final Encoded Yjs Bytes |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **2** | 5 x 2 | 10 | 0 / 0 | Yes / Yes | 3.98 / 4.25 | 4.88 / 7.58 | 10.49 / 16.21 / 16.21 | 15.18 / 16.55 / 16.55 | 5.51 | 15.78 | 162 B |
| **5** | 5 x 5 | 25 | 0 / 0 | Yes / Yes | 3.99 / 5.13 | 5.24 / 7.11 | 22.33 / 40.93 / 49.75 | 28.34 / 43.10 / 50.34 | 6.06 | 16.90 | 402 B |
| **10** | 5 x 10 | 50 | 0 / 0 | Yes / Yes | 3.44 / 4.32 | 4.63 / 7.17 | 88.30 / 137.25 / 148.52 | 94.34 / 138.18 / 149.29 | 6.49 | 14.99 | 802 B |
| **25** | 2 x 25 | 50 | 0 / 0 | Yes / Yes | 3.11 / 3.60 | 4.72 / 5.62 | 182.57 / 331.27 / 345.56 | 189.62 / 332.64 / 347.09 | 5.70 | 16.43 | 976 B |
| **50** | 2 x 50 | 100 | 0 / 0 | Yes / Yes | 3.07 / 3.48 | 5.54 / 7.66 | 484.59 / 868.92 / 902.58 | 489.53 / 878.83 / 912.82 | 10.65 | 14.94 | 1974 B |

### Observations & Limitations

- **Linear Queueing Under Synchronous Burst:** Because `persistQueue` serializes per-document PostgreSQL writes so `document:update-ack` and peer broadcast only occur after durable commit, simultaneous 50-editor bursts wait behind prior updates in the same document room (`484.59 ms` p50 durable ack at 50 simultaneous writers vs `10.49 ms` at 2 editors). At `100` edits in one room (`>= 50` uncompacted threshold), automatic background compaction also ran cleanly without dropping convergence.
- **Connection & Load Scaling:** WebSocket handshake (`3.07–3.99 ms` p50) and initial document join (`4.63–5.54 ms` p50) remained flat up to 50 concurrent connections on localhost.
- **Full CRDT Convergence:** All clients (`2` through `50` editors) plus fresh post-edit reload sockets reached 100% identical Yjs state vectors and extracted text with `0` errors and `0` unacknowledged edits.
- **Harness Conditions:** Local loopback excludes WAN/TLS jitter; `THROTTLE_LIMIT` and `THROTTLE_AUTH_LIMIT` were set to `10000` so localhost REST setup calls did not trip HTTP rate limits; per-socket WS limits (`60 updates/sec`) were not exceeded because rounds had `40 ms` spacing across distinct sockets.

---

## Phase 3 Productivity, Concurrency & Search Benchmark (2026-12-08)

### Environment & Software Versions

- **Timestamp:** `2026-12-08T18:18:50.151Z`
- **Host OS:** `Windows_NT 10.0.26300 (x64)`
- **CPU:** `AMD Ryzen 5 5600H with Radeon Graphics x 12`
- **RAM:** `15.34 GB`
- **Node.js:** `v24.8.0`
- **PostgreSQL:** `16-alpine` (`syncspace-postgres`, port `5432`, DB `syncspace_test`, `pg_trgm` + GIN FTS/trigram indexes)
- **Redis:** `7-alpine` (`syncspace-redis`, port `6380`, DB `1`)
- **Backend Mode:** Compiled production build (`node dist/main.js`, `NODE_ENV=production`)
- **Backend Process Resource Usage (at end of 1,000-task / 500-doc benchmark):**
  - Working set (RSS): `337.46 MB`
  - Cumulative process CPU time: `17.16 s`

### Methodology

- **Script:** `node scripts/benchmark-phase3.mjs`
- **Database query counts per operation (verified from Prisma/SQL calls):**
  - `GET /boards/:boardId`: live `WorkspaceMember` + `board` authz (2) + parallel `columns` + `tasks` w/ assignee/comment counts (2) = 4 queries.
  - `POST /tasks/:taskId/move`: `initialTask` lookup (1) + `$transaction` (`board_columns FOR UPDATE`, live `WorkspaceMember`, fresh `task`, dest `boardColumn`, column siblings, optional rebalance updates, `task.update`, `activityLog.create`).
  - `GET /workspaces/:workspaceId/search`: 2 auth/member queries + 1 parameterized `UNION ALL` FTS + trigram `$queryRaw` across `documents`, `boards`, and `tasks`.

### Raw Latency & Concurrency Results

| Operation / Workload | Samples | Errors / Collisions | Min (ms) | p50 (ms) | p95 (ms) | Max (ms) | Mean (ms) |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| Task Create (`POST /boards/:id/tasks`) | 30 | 0 errors | 30.13 | **32.27** | **41.37** | 64.15 | 34.28 |
| Board Load (30 tasks, `GET /boards/:id`) | 20 | 0 errors | 16.56 | **17.52** | **43.12** | 50.88 | 20.97 |
| Task Move (`POST /tasks/:id/move`) | 20 | 0 errors | 32.29 | **35.89** | **36.96** | 58.77 | 36.37 |
| Real-Time Task Propagation (HTTP -> peer `board:event`) | 20 | 0 missed | 32.29 | **35.90** | **36.96** | 58.78 | 36.38 |
| Concurrent Distinct Task Moves (10 pairs @ `targetIndex: 0`) | 10 pairs | **0 position collisions** | 53.30 | **55.63** | **90.13** | 90.13 | 62.03 |
| Concurrent Conflicting Same-Task Moves (`expectedVersion`) | 10 pairs | **10x `200` / 10x `409 Conflict`** | — | — | — | — | — |
| Comment + `@mention` Persist (`POST /tasks/:id/comments`) | 20 | 0 errors | 28.70 | **30.07** | **44.85** | 51.84 | 32.83 |
| Real-Time Notification Delivery (comment -> peer `notification:new`) | 20 | 0 missed | 28.70 | **30.07** | **44.86** | 51.84 | 32.83 |
| Post-Yjs-Edit Search Freshness (WS `document:update` -> `/search` hit) | 10 | **10 / 10 immediate hits** | 49.70 | **51.30** | **63.07** | 63.07 | 53.10 |

### Workspace Search Scaling (`GET /workspaces/:workspaceId/search`)

| Dataset Size in Workspace | Queries | Min (ms) | p50 (ms) | p95 (ms) | Max (ms) | Mean (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **100 Tasks + 100 Documents** (200 items) | 25 | 22.42 | **26.47** | **32.03** | 36.83 | 26.93 |
| **500 Tasks + 500 Documents** (1,000 items) | 25 | 44.05 | **56.21** | **74.43** | 75.53 | 57.93 |
| **1,000 Tasks + 500 Documents** (1,500 items) | 25 | 67.57 | **142.06** | **193.75** | 196.88 | 126.91 |

### Observations & Limitations

- **Zero Lost Updates Under Contention:** Deterministic `board_columns FOR UPDATE` locking + optimistic `expectedVersion` produced `0` position collisions across concurrent inserts at `targetIndex: 0` and clean `10`/`10` `409 Conflict` detection when two editors moved the same task concurrently.
- **Immediate Search Freshness:** Because `DocumentPersistenceService.appendUpdate` extracts and updates `documents.plain_text` inside the same transaction as `document_updates`, `10/10` search queries immediately after `document:update-ack` found the new text in `51.30 ms` median end-to-end latency.
- **Search Scaling Optimization Target (`142 ms` p50 at 1,500 rows):** Combining `similarity(title, q) > 0.25` and `coalesce(description, '') ILIKE ...` inside `OR` filters limits PostgreSQL's ability to rely solely on the GIN index at larger row counts without trigram `pg_trgm` operator (`%`) rewrites — an ideal, genuine Phase 4 query-plan optimization target alongside Phase 2 `persistQueue` micro-batching.

---

## Phase 4 Pre-Optimization Reproduced Baselines (2026-12-09)

> Baseline commit at start of Phase 4: `5d13d0b`. Original Phase 2 and Phase 3 measurements above are preserved untouched; below are same-session baseline reproductions before applying any Phase 4 optimizations.

- **Timestamp:** `2026-12-09T06:18:54.428Z` (P2) & `2026-12-09T06:19:30.351Z` (P3)
- **Host / Software:** `Windows_NT 10.0.26300 (x64)`, `AMD Ryzen 5 5600H x 12`, `15.34 GB RAM`, `Node v24.8.0`, PostgreSQL `16-alpine` (`syncspace_test`), Redis `7-alpine` (DB `1`), compiled `NODE_ENV=production` backend.

### Reproduced Collaboration Baseline (`node scripts/benchmark-phase2.mjs`)

| Editors | Total Edits | Errors / Unacked | Converged / Reload | Durable Ack p50 / p95 / p99 (ms) | Peer Broadcast p50 / p95 / p99 (ms) | RSS (MB) |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **2** | 10 | 0 / 0 | Yes / Yes | 13.35 / 21.08 / 21.08 | 20.55 / 21.41 / 21.41 | — |
| **5** | 25 | 0 / 0 | Yes / Yes | 64.12 / 97.51 / 101.98 | 68.27 / 98.32 / 102.87 | — |
| **10** | 50 | 0 / 0 | Yes / Yes | 259.92 / 436.92 / 458.90 | 272.25 / 438.13 / 459.82 | — |
| **25** | 50 | 0 / 0 | Yes / Yes | 376.18 / 700.19 / 730.66 | 378.65 / 702.48 / 732.77 | — |
| **50** | 100 | 0 / 0 | Yes / Yes | 880.69 / 1587.15 / 1645.09 | 885.99 / 1605.07 / 1662.47 | 242.34 |

### Reproduced Search & Task Concurrency Baseline (`node scripts/benchmark-phase3.mjs`)

- **Task Move p50 / p95:** `31.19 ms` / `35.33 ms` (`0` position collisions across 10 concurrent distinct pairs; `10`/`10` `409 Conflict` under contention).
- **Comment + `@mention` + Notification p50 / p95:** `29.20 ms` / `31.89 ms`.
- **Post-Yjs-Edit Search Freshness:** `10 / 10` immediate hits (`46.80 ms` p50, `57.67 ms` p95).
- **Search Scaling (`GET /workspaces/:id/search`):**
  - `200` items (`100` tasks + `100` docs): `24.94 ms` p50 / `34.90 ms` p95
  - `1,000` items (`500` tasks + `500` docs): `74.38 ms` p50 / `102.06 ms` p95
  - `1,500` items (`1,000` tasks + `500` docs): `155.17 ms` p50 / `179.72 ms` p95 (RSS `338.34 MB`, CPU `16.53 s`)

---

## Planned Future Benchmarks (Phase 4)

- `P4-01`: Collaboration stage profiling (queue wait vs live auth lookup vs Yjs apply vs PG transaction vs compaction)
- `P4-04`: Sequential vs durable micro-batching comparison (2–50 editors + sustained workloads)
- `P4-07`: PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` legacy vs generated `tsvector` + staged trigram search comparison
- `P4-08` / `P4-09`: Route-based frontend JS payload before/after profiling
