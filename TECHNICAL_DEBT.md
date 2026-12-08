# SyncSpace — Technical Debt Register

Track intentional shortcuts, temporary compromises, and structural limitations honestly.

| ID | Description | Reason Introduced | Impact | Severity | Proposed Improvement | Priority | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TD-001 | Local Windows host has Redis 3.0.504 running on port 6379 | Pre-existing unrelated host service | Docker Redis 7 mapped to host port `6380` (`6380:6379`) to avoid conflict | Low | Document `REDIS_PORT=6380` clearly in `.env.example` and `DEPLOYMENT.md` | Low | MITIGATED |
| TD-002 | `npm audit --omit=dev` in `backend/` flags `effect <=3.22.0` (3 high) via `prisma@7.10.1` -> `@prisma/config` | Upstream Prisma 7 transitive dependency (`@prisma/client` declares `peerOptional prisma`) | CLI/config-time ReDoS advisory; not executed in NestJS HTTP runtime | Low | Upgrade `prisma` / `@prisma/client` once Prisma ships patched `@prisma/config` with `effect` fix | Medium | OPEN |
| TD-003 | `frontend` `oxlint` reports 7 minor React style warnings (`only-export-components` in 3 context files, `set-state-in-effect` in 4 data-loading pages) | Co-located context hooks and standard `useEffect` fetch-loading pattern | 0 errors; Vite & TypeScript build cleanly | Low | Split context hook exports into separate files and use async-start pattern in Phase 4 polish | Low | OPEN |
| TD-004 | `@nestjs/throttler` uses default in-memory storage instead of shared Redis store | Single-node NestJS process in Phase 1 | Rate-limit counters would be per-replica if horizontally scaled | Low | Plug in Redis-backed `ThrottlerStorage` in Phase 2/4 when scaling horizontally | Medium | OPEN |
