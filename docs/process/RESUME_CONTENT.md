# SyncSpace — Resume Content (`P5-12`)

> Every bullet, stack tag, and number below maps directly to verified SyncSpace implementations and reproduced local benchmarks (`BENCHMARKS.md`, `PERFORMANCE_REPORT.md`). Update `<GitHub URL>` and `<Demo Link>` once published cleanly.

## Links Placeholders

- **Repository:** [`https://github.com/SathvikBhaskar/syncspace`](https://github.com/SathvikBhaskar/syncspace)
- **CI Run (`v1.0.0`):** [`https://github.com/SathvikBhaskar/syncspace/actions/runs/48267188033`](https://github.com/SathvikBhaskar/syncspace/actions/runs/48267188033)
- **Walkthrough Demo:** [`docs/assets/demo-walkthrough.webm`](https://github.com/SathvikBhaskar/syncspace/blob/main/docs/assets/demo-walkthrough.webm)

## Technology Stack

`TypeScript` · `React 19` · `Vite 8` · `Tailwind CSS v4` · `NestJS 11` · `PostgreSQL 16` · `Prisma 7` · `Redis 7` · `Socket.IO` · `Yjs (CRDT)` · `Tiptap v3` · `@dnd-kit` · `Argon2id` · `Jest` · `Playwright` · `Docker` · `Nginx` · `GitHub Actions`

---

## 1. One-Line Project Description

Multi-tenant real-time collaborative workspace combining simultaneous CRDT document editing (`Yjs` + `Tiptap`), transactional Kanban boards, live workspace RBAC, and staged PostgreSQL full-text search.

## 2. Two-Bullet Concise Resume Version

**SyncSpace — Real-Time Collaborative Workspace** | *TypeScript, React, NestJS, PostgreSQL, Redis, Socket.IO, Yjs, Docker*
- Built a multi-tenant collaborative platform featuring simultaneous Yjs CRDT rich-text editing, live awareness cursors, Redis TTL presence, transactional Kanban boards with row-level locking, threaded `@mentions`, and Argon2id + rotating `HttpOnly` refresh-token RBAC.
- Engineered bounded micro-batched group commits (`-90.4%` DB transactions; `-94.0%` sustained `10`-editor median ack latency), generated weighted `tsvector` GIN + staged PostgreSQL search (`-73.4%` latency at `1,500` items), and route-based code splitting (`-68.7%` `/login` JS gzip), verified by `98` automated tests (`54` unit, `32` live integration, `1` health E2E, `11` Playwright E2E).

## 3. Three-Bullet Detailed Resume Version

**SyncSpace — Real-Time Collaborative Workspace** | *React, TypeScript, NestJS, PostgreSQL, Prisma, Redis, Socket.IO, Yjs, Docker*
- Engineered a stateful NestJS WebSocket/CRDT synchronization engine validating Workspace RBAC live inside single-SQL batch commits, persisting binary Yjs deltas to PostgreSQL prior to acknowledgment, and isolating version restoration via monotonic document generation epochs.
- Reduced collaboration queueing contention via `2 ms / 64`-update micro-batching (`239 -> 23` DB transactions, `-90.4%`; `364.13 -> 33.63 ms` server ack p50; `642.22 -> 38.59 ms` client p50 under `10`-editor sustained load; `786.65 -> 258.20 ms` repeated `50`-editor client loopback p50 across 3 runs), and cut `1,500`-item search p50 by `73.4%` (`155.17 -> 41.20 ms`) using stored generated `search_vector` GIN indexes.
- Delivered concurrency-safe Kanban task reordering using deterministic ascending `board_columns FOR UPDATE` locks (prevented AB/BA cross-column move deadlocks in concurrency tests) plus `expectedVersion` `409 Conflict`, route code splitting (`-68.7%` login JS gzip), multi-stage non-root Docker/Nginx proxy configs, and Playwright + live Postgres/Redis integration suites (`98/98` tests passing).

## 4. Backend-Focused Version

- Designed and implemented modular NestJS 11 REST and Socket.IO `/collaboration` services with Argon2id hashing, SHA-256 refresh-token family reuse revocation, CSRF origin checks, and live PostgreSQL RBAC validation across HTTP and WebSocket updates.
- Resolved `50`-editor PostgreSQL queueing contention by staging candidate Yjs deltas in isolated preview documents and committing `2 ms / 64`-update batches inside ACID transactions (`-90.4%` DB txs, `-90.8%` server ack p50), preserving `100%` CRDT convergence and `0` lost acknowledged writes.
- Mitigated Kanban AB/BA move deadlocks across tested concurrent opposite-direction workloads with deterministic ascending `board_columns FOR UPDATE` locks, implemented idempotent `dedupeKey` transactional notifications (`ON CONFLICT DO NOTHING`), and sped up `1,500`-item workspace search by `73.4%` via generated `tsvector` GIN indexes and InitPlan SQL queries.

## 5. Full-Stack-Focused Version

- Architected SyncSpace end-to-end with React 19, Tiptap v3, Yjs, `@dnd-kit`, NestJS 11, PostgreSQL 16, Redis 7, and Socket.IO supporting live multi-cursor document editing, offline state-vector reconnect recovery, Kanban drag/keyboard workflows, and `Ctrl+K` command search.
- Coordinated cross-tab JWT refresh safely via `navigator.locks` and `BroadcastChannel`, added optimistic Kanban conflict rollback, cut `/login` initial JS gzip by `68.7%` (`318.98 -> 99.90 KiB`) via `React.lazy` + Vite chunking, and fixed WCAG modal focus restoration (`0px` overflow across `360px`–`1920px`).
- Hardened deployment with multi-stage non-root backend & unprivileged Nginx containers on internal DB/Redis networks, verified end-to-end via automated unit, live integration, and consecutive Playwright E2E runs.

## 6. SDE-Focused Version

- Built a concurrency-heavy collaborative platform combining conflict-free replicated data types (`Yjs`) for rich text, pessimistic `FOR UPDATE` column locking + optimistic `expectedVersion` checks for structured Kanban boards, and generation-isolated snapshot restoration.
- Profiled CPU vs DB bottlenecks (`EXPLAIN (ANALYZE, BUFFERS)` and stage telemetry), driving a `90.4%` drop in collaboration DB transactions, `73.4%` search latency reduction (`1,500` items), and `60.3%` workspace dashboard JS reduction without compromising durability or tenant isolation.
- Diagnosed and fixed genuine system failures across TypeScript CJS/ESM resolution, `READ COMMITTED` transfer races, pre-connect Socket.IO auth ordering, Windows child-pipe deadlocks, and React DOM `autoFocus` focus-trap conflicts, guarding each with permanent regression tests.
