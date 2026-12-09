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
- **Important latency distinction:** Every `document:update` in SyncSpace persists to PostgreSQL inside a per-document sequential `persistQueue` **before** emitting `document:update-ack` or broadcasting `document:update` to peer editors (see [ADR-007](../../DECISIONS/ADR-007-document-persistence-durability.md)). Therefore, both `durableAck` and `peerPropagation` include durable PostgreSQL persistence and queue serialization under burst concurrency.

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

### Observations & Limitations

- Local loopback measurements exclude WAN/TLS jitter.

---

## Phase 4 Optimization Benchmarks — `P4-01` & `P4-04` Collaboration Micro-Batching (2026-12-09)

- **Environment:** `Windows_NT 10.0.26300 (x64)`, `AMD Ryzen 5 5600H x 12`, `15.34 GB RAM`, `Node v24.8.0`, PostgreSQL `16-alpine`, Redis `7-alpine`, compiled `NODE_ENV=production` backend.

### `P4-01` Stage Profiling Breakdown (`50` Editors x `2` Rounds = `100` Updates, Warmed Pool)

Script: `node scripts/profile-collab.mjs` (`COLLAB_PROFILE_METRICS=1`).

| Stage / Counter | Sequential Mode (`p50` / `total`) | Batched Mode (`10 ms`, max `64`) | Change |
| :--- | :--- | :--- | :--- |
| PostgreSQL Transactions (`dbTxCount`) | `102` (`10.61 ms` mean prior; `7.48 ms` warmed p50, `833.47 ms` total) | `4` (`17.41 ms` p50, `99.70 ms` total) | **-96.1% txs / -88.0% DB write time** |
| Auth Lookups (`authLookupMs`) | `204` (`11.66 ms` p50, `5,896.68 ms` total) | `4` (`3.57 ms` p50, `22.08 ms` total) | **-99.6% total auth time** |
| Queue Wait (`queueWaitMs`) | `846.47 ms` p50 / `1,519.90 ms` p95 | `22.38 ms` p50 / `249.48 ms` p95 | **-97.4% p50 queue wait** |
| Payload Validate + Yjs Apply + `plainText` | `0.026 ms` + `0.473 ms` + `0.028 ms` p50 | `0.016 ms` + `1.704 ms` + `0.110 ms` p50 | CPU negligible (`< 2 ms`) |
| Server Handler Ack (`ackLatencyMs`) | `912.25 ms` p50 / `1,575.68 ms` p95 | `75.99 ms` p50 / `306.02 ms` p95 | **-91.7% server p50** |

### `P4-04` Parameter Sweep (`50` Editors x `2` Rounds, Selected Configurations)

Script: `node scripts/benchmark-phase4-collab.mjs` (`16` matrix runs across `2, 5, 10, 20 ms` x `8, 16, 32, 64`). Selected default: **`COLLAB_BATCH_WINDOW_MS=2`**, **`COLLAB_BATCH_MAX_SIZE=64`** (with `5 ms / 64` achieving nearly identical `111.96 ms` p50 and `4` DB txs).

| Window (ms) | Max Size | Client Ack p50 / p95 (ms) | Server Ack p50 (ms) | DB Txs | Max Batch | Converged |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 2 | 8 | 163.57 / 279.65 | 131.24 | 16 | 8 | Yes |
| 2 | 16 | 132.10 / 222.49 | 104.16 | 10 | 16 | Yes |
| 2 | 32 | 117.41 / 202.89 | 106.95 | 7 | 32 | Yes |
| **2** | **64** | **111.08 / 179.34** | **28.24** | **5** | **50** | **Yes** |
| 5 | 64 | 111.96 / 175.09 | 28.09 | 4 | 50 | Yes |
| 10 | 64 | 126.89 / 203.58 | 35.44 | 4 | 50 | Yes |
| 20 | 64 | 168.40 / 227.39 | 64.23 | 4 | 50 | Yes |

### `P4-04` Exact Phase 2 Workload Comparison (`sequential` vs `batched` `2 ms / 64`, 3 Repetitions Median)

| Editors | Total Edits | Sequential p50 / p95 (ms) | Batched p50 / p95 (ms) | p50 Change | Throughput (Sequential -> Batched ups) | Converged / Reload |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **2** | 10 | 10.88 / 18.36 | 29.46 / 31.21 | +18.58 ms *(overhead at 2 writers)* | 42.7 -> 41.7 | Yes / Yes (`0` lost) |
| **5** | 25 | 22.57 / 38.09 | 32.02 / 35.53 | +9.45 ms p50 / -6.7% p95 | 105.0 -> 109.5 | Yes / Yes (`0` lost) |
| **10** | 50 | 117.09 / 183.40 | **27.29 / 41.29** | **-76.7% (`4.29x`)** | 126.9 -> **208.4** | Yes / Yes (`0` lost) |
| **25** | 50 | 195.21 / 336.56 | **80.94 / 100.93** | **-58.5% (`2.41x`)** | 122.2 -> **305.9** | Yes / Yes (`0` lost) |
| **50** | 100 | 786.65 / 1,445.79 | **258.20 / 402.31** | **-67.2% (`3.05x`)** | 62.5 -> **209.6 (`3.35x`)** | Yes / Yes (`0` lost) |

- **Server & Resource Totals (across all 5 tiers in a full run, `239` edits):** DB transactions `239 -> 23` (**-90.4%**); server `ackLatencyMs` `364.13 ms -> 33.63 ms` p50 (**-90.8%**), `1,330.68 ms -> 94.67 ms` p95 (**-92.9%**); backend RSS `244.33 MB -> 216.65 MB`.
- **Target Caveat:** While server-side ack (`28.24–33.63 ms` p50) clears `< 100 ms`, single-host 50-client loopback `p50` across 3 repetitions measured `258.20 ms` (single run `111.08 ms`, original pre-sweep `5 ms / 64` `98.66 ms`) due to 50 concurrent client `Y.Doc`s + Socket.IO listeners sharing one Node process loop.

### `P4-04` Sustained Workloads (`10` Editors x `4 s` Continuous Editing)

| Rate / Editor (`Total Edits`) | Sequential p50 / p95 (ms) | Batched (`2 ms / 64`) p50 / p95 (ms) | Sustained Throughput | p50 Improvement |
| :--- | :---: | :---: | :---: | :---: |
| `2/s` (`80` edits) | 90.62 / 155.70 | **35.21 / 43.62** | `20.0 -> 20.0` ups | **-61.1%** |
| `5/s` (`200` edits) | 73.95 / 130.33 | **36.59 / 46.34** | `49.9 -> 50.0` ups | **-50.5%** |
| `10/s` (`400` edits) | 642.22 / 1,556.21 | **38.59 / 45.88** | `70.2 -> 100.0` ups | **-94.0% (`16.6x`)** |

- **Totals across sustained suite (`684` updates):** DB transactions `684 -> 71` (**-89.6%**), CPU `9.25 s -> 6.25 s`, RSS `269.11 MB -> 243.79 MB`, `100%` CRDT convergence with `0` errors/unacked updates.

---

---

## Phase 4 Search Profiling & Optimization Benchmarks (`P4-05` & `P4-07`, 2026-12-09)

- **Environment:** `Windows_NT 10.0.26300 (x64)`, `AMD Ryzen 5 5600H x 12`, `15.34 GB RAM`, `Node v24.8.0`, PostgreSQL `16-alpine` (`syncspace_test` with `search_vector` stored generated weighted `tsvector` + GIN indexes).

### `P4-05` vs `P4-07` `EXPLAIN (ANALYZE, BUFFERS)` Comparison (PostgreSQL Query Plans)

| Dataset Tier | Mode / Query Kind | Planning (ms) | Execution (ms) | Shared Hit Blocks | Observed Plan Behavior |
| :---: | :--- | :---: | :---: | :---: | :--- |
| **1,500** (`1,000` tasks + `500` docs) | Legacy (`release` exact) | 1.90 | 71.47 | 103 | `Seq Scan` on `documents` & `tasks` recomputing `to_tsvector`, `similarity()`, `ts_headline()` per row |
| **1,500** (`1,000` tasks + `500` docs) | Legacy (`kubernets` typo) | 2.30 | 49.58 | 103 | `Seq Scan` (`632` doc rows + `966` task rows filtered) |
| **5,000** (`3,500` tasks + `1,500` docs) | Legacy (`release` exact) | 1.20 | 152.20 | 257 | `Seq Scan` recomputing `to_tsvector` + `ts_headline` over all `354` matching rows |
| **5,000** (`3,500` tasks + `1,500` docs) | Legacy (`releas` prefix) | 1.46 | 157.84 | 257 | `Seq Scan` (`3,266` task rows filtered out) |
| **5,000** (`3,500` tasks + `1,500` docs) | Optimized Stage 1 (`release` exact) | 1.92 | **40.67** | 660 | Precomputed `search_vector` + deferred `ts_headline` only on `<= 20` shortlisted rows (**-73.3% exec time**) |
| **5,000** (`3,500` tasks + `1,500` docs) | Optimized Stage 1 (`kubern` prefix) | 1.11 | **21.81** | 660 | Precomputed `search_vector` + deferred `ts_headline` (**-86.2% vs legacy prefix**) |

> Note on planner selectivity at 5,000 single-workspace rows: When 100% of seeded table rows belong to a single small workspace (~660 cached heap pages), PostgreSQL's cost optimizer estimates sequential heap scans of cached pages + precomputed `search_vector` matches faster than multi-entry GIN bitmap heap fetches, while multi-tenant production tables benefit automatically from `documents_search_vector_gin_idx` (`1,360 kB`), `tasks_search_vector_gin_idx` (`2,104 kB`), and `boards_search_vector_gin_idx` (`24 kB`).

### `P4-07` End-to-End API Comparison — Controlled Corpus (`node scripts/benchmark-phase4-search.mjs`, `25` queries/tier)

| Dataset Tier | Legacy p50 / p95 (ms) | Optimized p50 / p95 (ms) | p50 Improvement |
| :---: | :---: | :---: | :---: |
| **200** (`100` tasks + `100` docs) | 14.27 / 17.74 | 24.33 / 30.44 | +10.06 ms *(Stage 2 trigram fallback invoked when sparse)* |
| **1,000** (`500` tasks + `500` docs) | 29.96 / 34.59 | **19.01 / 24.47** | **-36.5%** |
| **1,500** (`1,000` tasks + `500` docs) | 38.51 / 43.40 | **21.00 / 29.76** | **-45.5% (`1.83x`)** |
| **5,000** (`3,500` tasks + `1,500` docs) | 105.84 / 133.18 | **46.81 / 89.16** | **-55.8% (`2.26x`)** |

- **Post-Yjs-Edit Search Freshness (`10` edits):** `10 / 10` immediate hits (`47.46 ms` p50, `78.38 ms` p95); document write round-trip with generated `search_vector` maintenance: `15.96 ms` p50.

### `P4-07` Re-Run of Exact Phase 3 Workload (`node scripts/benchmark-phase3.mjs`, `SEARCH_MODE=optimized`)

| Metric | Pre-Opt Reproduced Baseline | Post-Opt (`SEARCH_MODE=optimized`) | Improvement |
| :--- | :---: | :---: | :---: |
| Search @ `200` items (`p50` / `p95`) | 24.94 / 34.90 ms | 25.48 / 33.28 ms | Flat / -4.6% p95 |
| Search @ `1,000` items (`p50` / `p95`) | 74.38 / 102.06 ms | **51.73 / 61.27 ms** | **-30.5% p50 / -40.0% p95** |
| Search @ `1,500` items (`p50` / `p95`) | 155.17 / 179.72 ms | **41.20 / 80.95 ms** | **-73.4% p50 (`3.77x`) / -55.0% p95** |
| Post-Yjs-Edit Freshness (`10` edits) | 10 / 10 (`46.80 ms` p50) | **10 / 10 (`30.50 ms` p50)** | **-34.8% (freshness preserved)** |

---

---

## Phase 4 Frontend Route Bundle Profiling (`P4-08` & `P4-09`, Re-Measured Post-Phase 5 Landing Page on 2026-12-09)

- **Methodology:** `node scripts/profile-frontend.mjs` (Playwright Chromium against compiled `vite preview --port 4173` + compiled NestJS `:3001`), mapping network-loaded `/assets/*.js` & `.css` files to exact on-disk byte & gzip sizes plus Navigation Timing & LCP metrics.

| Route | Pre-Split JS Raw / Gzip | Post-Split JS Raw / Gzip | JS Gzip Reduction | Pre-Split -> Post-Split Requests | Route Timing (`domContentLoaded` / `LCP`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`/`** *(Phase 5 public landing)* | — *(added in Phase 5)* | **`317.53 KiB / 102.49 KiB`** | — *(no Tiptap/Yjs/dnd-kit/WS)* | `8` *(0 -> 8)* | `56.2 ms` / `156 ms` |
| **`/login`** *(cold unauth)* | `1,059.42 KiB / 318.98 KiB` | **`308.98 KiB / 99.90 KiB`** | **-68.7% (`3.19x`)** | `1 -> 7` | `27.7 ms` / `84 ms` |
| **`/workspaces/:id`** *(dashboard)* | `1,059.42 KiB / 318.98 KiB` | **`394.35 KiB / 126.78 KiB`** | **-60.3% (`2.52x`)** | `1 -> 27` | `28.7 ms` / `464 ms` |
| **`/boards/:id`** *(Kanban)* | `1,059.42 KiB / 318.98 KiB` | **`464.72 KiB / 150.04 KiB`** | **-53.0%** | `1 -> 30` | `28.9 ms` / `440 ms` |
| **`/documents/:id`** *(Tiptap + Yjs)* | `1,059.42 KiB / 318.98 KiB` | **`947.27 KiB / 299.80 KiB`** | **-6.0%** *(no `@dnd-kit`)* | `1 -> 28` | `35.8 ms` / `472 ms` |

- **Verified Chunk Isolation:** `LandingPage` (`11.85 KiB` raw / `3.57 KiB` gzip) and `/login` (`99.90 KiB` gzip total, `< 150 kB` target) isolate `tiptap-yjs` (`520.92 KiB` raw / `162.94 KiB` gzip), `dnd-kit` (`45.66 KiB` / `14.87 KiB` gzip), and `socket-io` (`40.17 KiB` / `12.46 KiB` gzip) cleanly onto only the authenticated routes that require them.
- **Note on Total Build Size & Vite Reporter Units:** Total aggregate output across `48` split JS chunks is `1,091.40 KiB` (`348.53 KiB` gzip) on disk (`1024`-base), while cold `/login` (`99.90 KiB` gzip), `/` landing (`102.49 KiB` gzip), and `/workspaces/:id` (`126.78 KiB` gzip) stay comfortably below initial-payload targets (`< 150 kB` and `< 200 kB`).

---

## Phase 4 Performance Summary

- Complete before-and-after analysis and Phase 4 target attainment tables are maintained in [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md).
