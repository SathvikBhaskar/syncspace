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

## Planned Future Benchmarks (Phase 3–4)

- Kanban board column/card concurrent move throughput
- Multi-instance Socket.IO Redis Streams adapter fan-out overhead
