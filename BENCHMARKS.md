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

## Planned Future Benchmarks (Phase 2–4)

- WebSocket message round-trip latency
- Concurrent Yjs document editors & synchronization convergence latency
- Redis presence read/write latency
