# SyncSpace — Portfolio Integration Content (`P5-12`)

- **Project Title:** SyncSpace — Real-Time Collaborative Workspace
- **Links:** GitHub ([`https://github.com/SathvikBhaskar/syncspace`](https://github.com/SathvikBhaskar/syncspace)) · Walkthrough Video ([`docs/assets/demo-walkthrough.webm`](https://github.com/SathvikBhaskar/syncspace/blob/main/docs/assets/demo-walkthrough.webm)) · CI Run ([`48267188033`](https://github.com/SathvikBhaskar/syncspace/actions/runs/48267188033))
- **Technology Tags:** `TypeScript`, `React 19`, `NestJS 11`, `PostgreSQL 16`, `Prisma 7`, `Redis 7`, `Socket.IO`, `Yjs`, `Tiptap`, `@dnd-kit`, `Tailwind CSS`, `Playwright`, `Jest`, `Docker`, `Nginx`, `GitHub Actions`

## Short Description

A full-stack multi-tenant team workspace combining real-time CRDT document editing (`Yjs` + `Tiptap`), transactional Kanban task boards, live workspace authorization, and indexed PostgreSQL full-text search.

## Detailed Description

SyncSpace bridges collaborative document editing and structured project tracking inside a single isolated multi-tenant platform. Teams manage workspaces with centralized `OWNER`/`ADMIN`/`EDITOR`/`VIEWER` roles enforced live against PostgreSQL on every HTTP route and WebSocket mutation, collaborate concurrently on nested rich-text documents backed by binary Yjs CRDT delta persistence and Redis presence, track work on concurrency-safe Kanban boards (deterministic ascending `FOR UPDATE` column locks) with real-time Socket.IO broadcasts, and search freshly edited document bodies and tasks immediately via weighted PostgreSQL full-text indexes.

## Key Engineering Challenges & Solutions

1. **Durability vs. Concurrency Bottleneck in Real-Time Persistence (`ADR-016`):** Sequential per-update transactions caused `846.47 ms` median queueing delay at `50` editors even though CPU Yjs work took `< 1 ms`. Bounded `2 ms / 64`-update micro-batching + isolated `previewDoc` validation + single-SQL JOIN batch RBAC cut DB transactions by `90.4%` (`239 -> 23`) and sustained `10`-editor p50 ack latency by `94.0%` (`642.22 -> 38.59 ms`) while still acknowledging only *after* PostgreSQL commit.
2. **Stale-Edit Prevention in Version Restoration (`ADR-010`):** Applying naive overwrite deltas lets disconnected CRDT peers re-merge old text. Restoring snapshots atomically snapshots a pre-restore backup, increments `documents.generation`, fences queued batch commits, and tells clients to mount a fresh `Y.Doc`.
3. **Kanban Concurrency Without CRDT Ambiguity (`ADR-011`):** Simultaneous opposite-direction card drags risk AB/BA SQL deadlocks and silent overwrites. `BoardsService.moveTask` locks sorted `board_columns FOR UPDATE`, revalidates `CONTENT_WRITE` inside the transaction, enforces `expectedVersion` (`409 Conflict` + `latestTask`), and uses `1024`-gapped integer positioning.
4. **PostgreSQL Search Speed With Zero Indexing Lag (`ADR-017`):** Replacing `OR`-combined `ILIKE`/`similarity()` scans with `STORED` generated weighted `search_vector` GIN indexes, InitPlan FTS queries, and deferred `ts_headline` cut `1,500`-item median search latency by `73.4%` (`155.17 -> 41.20 ms`) while retaining `10/10` immediate visibility after collaborative edits.

## Verified Local Benchmarks (`BENCHMARKS.md`, `PERFORMANCE_REPORT.md`)

- **Collaboration DB Transactions (5-tier workload):** `239 -> 23` (**-90.4%**)
- **Sustained `10` Editors x `10/s` (`400` edits):** `642.22 -> 38.59 ms` p50 (**-94.0%**)
- **Repeated `50`-Editor Client Loopback (`3` reps median):** `786.65 -> 258.20 ms` p50 (**-67.2%**; `111.08 ms` single sweep; server ack `364.13 -> 33.63 ms`)
- **Workspace Search (`1,500` items exact P3 script):** `155.17 -> 41.20 ms` p50 (**-73.4%**) · **`5,000` items:** `105.84 -> 46.81 ms` p50 (**-55.8%**)
- **Initial JS Payload (gzip):** `/login` `318.98 -> 99.90 KiB` (**-68.7%**), `/` Landing **`102.49 KiB`**, Dashboard `318.98 -> 126.78 KiB` (**-60.3%**)

## Screenshots

- [`docs/assets/landing.png`](docs/assets/landing.png) — Public landing page & value overview
- [`docs/assets/workspace-dashboard.png`](docs/assets/workspace-dashboard.png) — Workspace overview dashboard
- [`docs/assets/collaborative-editor.png`](docs/assets/collaborative-editor.png) — Tiptap + Yjs collaborative editor & sync badge
- [`docs/assets/kanban-board.png`](docs/assets/kanban-board.png) — Multi-column `@dnd-kit` Kanban board
- [`docs/assets/task-details.png`](docs/assets/task-details.png) — Task drawer & threaded `@mentions`
- [`docs/assets/command-search.png`](docs/assets/command-search.png) — `Ctrl/Cmd+K` global workspace search
- [`docs/assets/architecture.svg`](docs/assets/architecture.svg) — System architecture diagram

## Known Limitations (Honest Scope Boundaries)

- All latency metrics come from local Windows/Docker loopback benchmarks (`Ryzen 5 5600H`), and repeated `50`-editor client loopback (`258.20 ms` p50) remained above the aspirational `< 100 ms` target (`2`-editor window also adds `+18.58 ms` over sequential writes).
- Collaboration runs on a **single authoritative backend instance** (`P4-16` / `TD-005`) rather than multi-node Yjs sharding.
- Full multi-stage container builds (`backend/Dockerfile`, `frontend/Dockerfile`) and production Compose restart persistence passed cleanly on GitHub Actions `ubuntu-latest` ([`48267188033`](https://github.com/SathvikBhaskar/syncspace/actions/runs/48267188033)); uncached Docker Hub pulls on this Windows host remain affected by local Docker Desktop proxy TLS (`TD-009`).
