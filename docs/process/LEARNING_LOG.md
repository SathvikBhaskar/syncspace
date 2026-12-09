# SyncSpace — Learning Log

Student-friendly explanations of core engineering concepts implemented in SyncSpace, mapped directly to actual files in the codebase.

---

## 1. JWT Access Tokens & Refresh Token Rotation
- **What it is:** A two-token pattern: a short-lived signed JWT (`15m`) proves identity on API calls, while a longer-lived opaque refresh token (`7d`) obtains new access tokens.
- **Why SyncSpace needs it:** Stateless JWTs cannot be revoked individually without checking a store on every request, whereas keeping JWTs short-lived (15m) in JS memory and rotating database-backed refresh tokens in an `HttpOnly` cookie limits XSS exposure and enables immediate logout and theft detection.
- **How it works in SyncSpace:**
  - `backend/src/auth/auth.service.ts` generates a 48-byte random token, stores only its `SHA-256` hash (`tokenHash`) with a `familyId` in PostgreSQL `refresh_tokens`, and sets the raw token in an `HttpOnly`, `SameSite=Lax` cookie (`auth.controller.ts`).
  - On `POST /api/v1/auth/refresh`, `prisma.$transaction` marks the old token revoked (`replacedById`) and issues a replacement in the same `familyId`. If an already-revoked token is replayed, the entire `familyId` is revoked immediately.
  - On the frontend (`frontend/src/lib/api.ts`), concurrent 401s share one `refreshPromise`, and browser tabs coordinate via `navigator.locks` + `BroadcastChannel` so parallel tabs do not race and trigger false reuse detection.
- **Common mistakes:** Storing JWTs in `localStorage`, storing raw refresh tokens in the database, or forgetting to verify `Origin`/custom headers on cookie-authenticated endpoints.

## 2. Role-Based Access Control (RBAC) & Tenant Isolation
- **What it is:** Restricting every resource query and mutation to verified members of that tenant (`workspaceId`) whose current role grants the required permission.
- **Why SyncSpace needs it:** Multiple teams share the same database tables. Without strict backend membership checks on every `:workspaceId` endpoint, guessing a UUID would leak another team's data (Insecure Direct Object Reference / IDOR).
- **How it works in SyncSpace:**
  - `backend/src/workspaces/permissions.ts` centralizes `ROLE_PERMISSIONS` (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`) and hierarchy helpers (`canInviteRole`, `canChangeMemberRole`, `canRemoveMember`).
  - `WorkspaceMemberGuard` validates the UUID parameter and queries PostgreSQL `workspace_members` live on every request so role downgrades take effect immediately.
- **Common mistakes:** Relying only on frontend route hiding or embedding workspace roles inside long-lived JWT claims where downgrades don't apply until token expiry.

## 3. Database Transactions (`prisma.$transaction`) & Atomicity
- **What it is:** Grouping multiple SQL operations so either all commit together or all roll back on error.
- **Why SyncSpace needs it:** Creating a workspace must create both the `Workspace` and the creator's `OWNER` `WorkspaceMember` row; accepting an invitation must atomically verify `PENDING`, mark `ACCEPTED`, and insert `WorkspaceMember`; transferring ownership must update `workspace.ownerId` and swap both member rows together.
- **Real lesson learned (`ISS-002`):** Updating an invitation to `EXPIRED` inside a `$transaction` and then throwing `BadRequestException` caused PostgreSQL to roll back the `EXPIRED` status! Returning an outcome object from `$transaction` and persisting `EXPIRED` outside the aborted transaction fixed it cleanly.

## 4. Database Indexing
- **What it is:** B-tree data structures maintained by PostgreSQL on frequently queried columns (`users.email`, `refresh_tokens.token_hash`, `(workspace_id, user_id)`, `workspace_invitations.token_hash`).
- **Why SyncSpace needs it:** Every authenticated workspace call runs `workspaceMember.findUnique` on `(workspaceId, userId)`; composite unique indexing keeps this lookup ~2 ms even as tables grow (`BENCHMARKS.md`).

## 5. Docker & Multi-Container Development
- **What it is:** Packaging PostgreSQL 16 and Redis 7 in isolated containers (`docker-compose.yml`) with healthchecks and named volumes.
- **Why SyncSpace needs it:** Ensures identical database/cache behavior across developer machines and CI without polluting the host OS (including mapping Redis to `6380` to avoid colliding with a pre-existing host Redis service on `6379`).

## 6. Conflict-Free Replicated Data Types (CRDTs) & Yjs State Vectors
- **What it is:** A data structure (`Y.Doc`) where concurrent edits on independent clients produce delta updates (`Uint8Array`) that commute and associate, converging to an identical state regardless of delivery order or duplicate retries.
- **Why SyncSpace needs it:** Last-write-wins HTML string replacement silently destroys teammates' concurrent keystrokes. Yjs merges simultaneous character-level edits deterministically.
- **How it works in SyncSpace:**
  - `frontend/src/lib/yjs-socket-provider.ts` binds Tiptap v3 (`@tiptap/extension-collaboration`) to an isolated `Y.Doc` per editor session and exchanges compact binary diffs (`Y.encodeStateVector`, `Y.encodeStateAsUpdate`).
  - `backend/src/collaboration/document-room.manager.ts` maintains one authoritative server `Y.Doc` per active room, validates every incoming binary update (`MAX_UPDATE_BYTES = 256 KB`), skips empty/duplicate diffs via `Y.diffUpdate`, persists to PostgreSQL first, and broadcasts to peers.
- **Common mistakes:** Replacing document HTML on save, reusing one shared `Y.Doc` singleton across tests or components, or forgetting idempotent duplicate handling on reconnect.

## 7. WebSocket Lifecycle, Middleware Auth & Reconnection
- **What it is:** Persistent bidirectional Socket.IO transport on `/collaboration` with JWT handshake verification, event routing, and state-vector resynchronization after network drops.
- **Why SyncSpace needs it:** Polling REST endpoints cannot deliver sub-20 ms collaborative keystrokes or live peer cursors.
- **How it works in SyncSpace & real bug fixed (`ISS-004`):** Authenticating inside `handleConnection` (`async`) raced with clients emitting `document:join` right on `connect`. Moving JWT & Origin checks into `CollaborationGateway.afterInit` (`server.use(...)` middleware) ensures `connect` only fires after authentication finishes.
- **Common mistakes:** Skipping `Origin` checks on WebSockets, failing to revalidate RBAC on live connections when roles change (`ISS` prevention via `CollaborationEventsService`), or sharing Socket.IO `Manager` instances across React `<StrictMode>` teardown without `forceNew: true`.

## 8. Durable Event-Sourced Updates, Compaction & Generation Restoration
- **What it is:** Appending small incremental CRDT diffs (`document_updates`) for durability, periodically folding them into `documents.yjsState` (`COMPACTION_UPDATE_THRESHOLD = 50`), and separating version restorations with monotonic epoch `generation` numbers.
- **Why SyncSpace needs it:** Storing a snapshot on every keystroke would bloat Postgres, while replaying thousands of old updates forever would slow loads; meanwhile merging an old restored snapshot into active CRDT clients would resurrect deleted text without a generation bump (`ADR-010`).
- **How it works in SyncSpace:** `DocumentPersistenceService.compactUpdates` deletes only `id <= maxId` inside a transaction; `restoreVersion` auto-snapshots current work, bumps `generation + 1`, clears queued stale updates, and broadcasts `document:restored` so active clients spin up a fresh `Y.Doc`.

## 9. Ephemeral Redis Presence vs Persistent PostgreSQL State
- **What it is:** Storing transient online collaborator lists (`syncspace:presence:<documentId>` Hashes with a `90 s` TTL) in Redis (`PresenceService`) instead of hammering PostgreSQL rows on connect/cursor heartbeats, while keeping Yjs Awareness cursor coordinates purely ephemeral.
- **Common mistakes:** Never expiring presence keys when a tab crashes without a clean disconnect frame.

---

## 10. Optimistic Concurrency Control (`Task.version` & `409 Conflict`)
- **What it is:** Attaching a monotonic version counter (`Task.version`) to editable records so the server rejects an update when the database copy changed since the caller read it (`expectedVersion !== current.version`).
- **How it works in SyncSpace:** `backend/src/boards/boards.service.ts` (`moveTask`, `updateTask`) checks optional `expectedVersion` inside `prisma.$transaction`; mismatches throw `ConflictException` carrying `latestTask` (propagated by `AllExceptionsFilter`), preventing silent last-write-wins overwrites.

## 11. Database Isolation Levels & Explicit Row Locking
- **What it is:** Controlling how concurrent PostgreSQL transactions observe and serialize shared state (`READ COMMITTED` default plus `SELECT ... FOR UPDATE` row locks).
- **How it works in SyncSpace:** Under PostgreSQL `READ COMMITTED`, two transactions moving cards simultaneously into a column can read identical neighbor snapshots unless serialized. `BoardsService` locks affected `board_columns` rows deterministically in ascending UUID order (`ORDER BY id ASC FOR UPDATE`) so opposite-direction cross-column moves (`A -> B` and `B -> A`) never cause AB/BA deadlocks (`ADR-011`).

## 12. Lost-Update Anomalies
- **What it is:** Two concurrent readers fetch state `v1`; Writer A saves `v2` and Writer B overwrites `v2` with stale edits based on `v1`, silently erasing A's change.
- **How it works in SyncSpace:** Combining `Task.version` checks (`409 Conflict`) on Kanban card updates/moves with Yjs CRDT merging on rich-text documents eliminates silent lost updates across both structured tasks and unstructured text.

## 13. Transactional Task Movement
- **What it is:** Validating workspace permissions (`CONTENT_WRITE`), locking source/target columns, recalculating positions/rebalances, updating `boardId`/`columnId`/`version`/`completedAt`, and recording `ActivityLog` + `Notification` inside one atomic `prisma.$transaction`.
- **Source file:** `backend/src/boards/boards.service.ts`.

## 14. Fractional / Gapped Indexing (`POSITION_STEP = 1024`)
- **What it is:** Leaving wide numeric gaps between sorted task positions (`1024, 2048, 3072...`) so reordering updates only the moved task row using integer midpoints (`computeInsertedPosition`) instead of shifting every sibling row on every drag.
- **Rebalancing safeguard:** When repeated insertions narrow an adjacent gap to `<= 1`, `BoardsService` deterministically re-spaces only that column inside the locked transaction (`ADR-011`).

## 15. Optimistic Frontend Updates & Rollback
- **What it is:** Applying the dragged task card position immediately in React state (`frontend/src/pages/BoardDetailPage.tsx`) before the `POST /tasks/:id/move` HTTP call resolves, then committing the server response or rolling back to prior columns + showing a clear conflict/error message when a move fails (`409` / `403`).

## 16. Event-Driven Architecture (`CollaborationEventsService`)
- **What it is:** Decoupling domain mutations (`BoardsService`, `CommentsService`, `NotificationsService`, `WorkspacesService`) from transport delivery (`CollaborationGateway`) via an in-process domain event bus (`backend/src/collaboration/collaboration-events.service.ts`) emitted strictly **after** database transactions commit (`emitCommitted`), preventing peers from receiving events for rolled-back transactions (`ADR-012`).

## 17. Durable vs Ephemeral Notifications
- **What it is:** Persisting actionable user alerts (`MENTION`, `TASK_ASSIGNED`, `TASK_UPDATED`, `COMMENT_REPLY`, `ROLE_CHANGED`) in PostgreSQL `notifications` inside the originating transaction (`backend/src/notifications/notifications.service.ts`) while delivering live `notification:new/read/read-all` pushes over Socket.IO `user:<userId>` rooms—contrast with ephemeral Redis Presence hashes (`90 s` TTL) where stale state should expire automatically (`ADR-013`).

## 18. Idempotency (`dedupeKey` & `clientUpdateId`)
- **What it is:** Designing operations so duplicate execution produces one effect instead of duplicate rows or aborted SQL transactions.
- **How it works in SyncSpace:** Yjs sync deduplicates retries via `document_updates` / `clientUpdateId` acks, and `NotificationsService.createInTransaction` uses `createMany({ skipDuplicates: true })` (`ON CONFLICT DO NOTHING` on `notifications.dedupeKey`) so duplicate dedupe hits never place the enclosing PostgreSQL transaction into an aborted `25P02` state.

## 19. PostgreSQL Full-Text Search (`tsvector`, `plainto_tsquery`, `ts_headline`)
- **What it is:** Tokenizing and stemming English text (`to_tsvector('english', ...)`) paired with normalized user queries (`plainto_tsquery`) and highlighted snippet extraction (`ts_headline`) inside SQL (`backend/src/search/search.service.ts`), backed by synchronous `documents.plainText` updates during Yjs commits (`DocumentPersistenceService`) so fresh edits appear immediately (`ADR-015`).

## 20. GIN Indexes (`FTS` & `pg_trgm`)
- **What it is:** Generalized Inverted Indexes mapping lexemes (`to_tsvector`) and character 3-grams (`gin_trgm_ops` from PostgreSQL's `pg_trgm` extension) to matching heap rows (`backend/prisma/migrations/20261208180000_add_phase3_productivity_features/migration.sql`), balancing ranked FTS queries with substring/typo tolerance (`TD-008` documents optimization past 1,500 items).

## 21. Search Ranking (`ts_rank_cd` + Trigram Similarity)
- **What it is:** Scoring candidate matches via cover-density FTS ranking (`ts_rank_cd`) boosted for exact/title matches and combined with `pg_trgm` `similarity()` (`SearchService`), while excluding archived records and unauthorized workspaces.

## 22. Debouncing, Request Cancellation & Sequence Guards
- **What it is:** Delaying rapid keystroke-driven API calls until input pauses (`180 ms` timer in `frontend/src/components/search/CommandSearchModal.tsx`), aborting stale in-flight requests (`AbortController`), and discarding out-of-order responses using `requestSeqRef` and `searchedWorkspaceId`.

## 23. Cursor-Based Pagination
- **What it is:** Paginating reverse-chronological feeds cleanly using a stable item ID cursor (`?limit=20&cursor=UUID` in `ActivityController`, `NotificationsController`, `CommentsController`) instead of offset pagination that skips or duplicates rows when new activity or comments arrive mid-scroll.

## 24. Multi-Tenant Authorization Across Productivity Flows
- **What it is:** Enforcing live `WorkspaceMember` & RBAC checks not only on HTTP workspace routes (`WorkspaceMemberGuard`) and document sockets, but inside Kanban board room joins (`authorizeBoardJoin`), column/task mutations, `@mention` member resolution (`CommentsService`), search queries (`SearchService`), and notification listing (`workspace.members.some({ userId })`), so removed users immediately lose visibility even into prior workspace alerts (`SECURITY.md`).

---

## Phase 4 — Performance Optimization, Reliability & Containerization Concepts

## 25. Group Commits
- **What it is:** Combining multiple independent logical write operations (here, `document_updates` rows from one or more editors within a document room) into a single database `BEGIN ... COMMIT` transaction.
- **Why it exists & SyncSpace usage:** Every PostgreSQL commit forces transaction-log (`WAL`) durability overhead. In Phase 2, `102` updates across `50` editors triggered `102` individual transactions (`833.47 ms` total DB write time). `DocumentPersistenceService.appendUpdatesBatch` (`createManyAndReturn`) groups up to `64` queued updates per commit, cutting `5`-tier DB transactions by `90.4%` (`239 -> 23`) while retaining strict durability before `document:update-ack` (`ADR-016`).
- **Common mistake:** Emitting `ack` or broadcasting updates *before* the group commit completes, which silently loses edits if the transaction fails or restarts mid-batch.

## 26. Micro-Batching
- **What it is:** Collecting incoming work over a very short bounded window (`COLLAB_BATCH_WINDOW_MS=2` ms) or up to a batch-size threshold (`COLLAB_BATCH_MAX_SIZE=64`) before flushing as one unit.
- **Trade-offs:** Adds a tiny fixed timer delay when only 1–2 writers edit slowly (`10.88 -> 29.46 ms` p50 at 2 editors), in exchange for `4.29x–16.6x` lower latency and higher throughput under `10–50`-editor bursts (`backend/src/collaboration/document-room.manager.ts`).

## 27. Queueing Latency
- **What it is:** The time a request or update spends waiting in memory behind earlier work before its actual CPU or I/O execution starts (Little's Law / M/M/1 queueing explosion as arrival rate nears service rate).
- **SyncSpace finding (`P4-01`):** Instrumentation proved CPU work (`0.473 ms` Yjs apply, `0.028 ms` plain-text extract) was `< 1%` of `50`-editor p50 (`912.25 ms`); **`846.47 ms` p50 was pure queue wait** behind serialized transactions. Shrinking DB trips collapsed server ack p50 by `90.8%`.

## 28. Backpressure
- **What it is:** Bounding queue growth (`pendingBatch` / queue cap `200` in `DocumentRoomManager`) and rejecting excess inputs explicitly (`QUEUE_OVERLOADED` / rate limits) rather than letting unbounded queues exhaust heap memory (OOM crash).
- **Important detail:** Must pair with isolated `previewDoc` validation so one malformed frame rejects cleanly without aborting healthy sibling updates in the queue.

## 29. Durability
- **What it is:** The guarantee that once the system acknowledges an operation as saved (`document:update-ack { persisted: true }`), a process crash or server restart will not lose that state.
- **How SyncSpace enforces it:** Updates only advance `room.doc`, emit `document:update-ack`, and broadcast `document:update` *after* PostgreSQL commits `document_updates` and updated `documents.plain_text`. Database failures leave `room.doc` untouched and evict the room cleanly (`phase4-reliability.integration.spec.ts`).

## 30. Database Transaction Overhead
- **What it is:** Beyond raw row serialization, each Prisma transaction incurs connection pool checkout, `BEGIN` / `COMMIT` round-trips, lock acquisition, and `WAL` flush. Pair with query counts inside services (`CollaborationAuthService.getBatchCommitAuthState` replaced `204` per-update membership queries across `5,896.68 ms` with `4` single-SQL JOIN queries totaling `22.08 ms`).

## 31. PostgreSQL Query Planning (`EXPLAIN ANALYZE` & InitPlan)
- **What it is:** PostgreSQL's planner chooses `Seq Scan`, `Index Scan`, or `Bitmap Heap Scan` based on table statistics, filter predicates, and selectivity.
- **SyncSpace lesson (`P4-05`–`P4-07`):** Putting `plainto_tsquery`, `ILIKE`, and `similarity()` inside an `OR` forced `Seq Scan` (`157.84 ms` at 5k rows). Moreover, `CROSS JOIN fts_query` can prevent index plans, whereas scalar subquery `search_vector @@ (SELECT tsq FROM fts_query)` lets Postgres evaluate the constant query once as an **`InitPlan`** (`EXPLAIN (ANALYZE, BUFFERS)`). Note also: on small single-tenant cached tables (~660 pages), Postgres intentionally prefers scanning cached heap pages over GIN bitmaps unless multi-tenant selectivity narrows row percentages.

## 32. GIN Indexes
- **What it is:** Generalized Inverted Indexes mapping tokenized lexemes (`tsvector`) or trigrams (`gin_trgm_ops`) directly to heap tuple IDs (`backend/prisma/migrations/20261209000000_phase4_search_optimization/migration.sql`). Faster multi-tenant reads at the cost of extra disk footprint (`1,360 kB` docs + `2,104 kB` tasks at 5k items) and modest write maintenance (`15.96 ms` doc update round-trip).

## 33. Generated Columns (`GENERATED ALWAYS AS (...) STORED`)
- **What it is:** Database-managed columns (`search_vector`) computed automatically on every `INSERT`/`UPDATE` from `title`/`name` (weight `'A'`) and `plain_text`/`description` (weight `'B'`). Keeps `to_tsvector` tokenization out of every search `SELECT` query while preserving `10/10` immediate post-Yjs freshness (`ADR-017`).

## 34. Code Splitting
- **What it is:** Partitioning frontend JavaScript into route/feature chunks (`React.lazy`, `Suspense`, `ChunkErrorBoundary`, and Vite 8 `build.rolldownOptions.output.codeSplitting.groups` isolating `tiptap-yjs`, `dnd-kit`, `socket-io`, `react-vendor`). Cuts unauthenticated `/login` JS gzip `-68.9%` (`318.98 -> 99.23 KiB`) and dashboard JS gzip `-60.7%` (`125.30 KiB`) while increasing total chunk count cleanly (`ADR-018`).

## 35. Browser Performance Metrics
- **What it is:** Real client-side loading metrics measured via Navigation Timing & `LargestContentfulPaint` (`scripts/profile-frontend.mjs`): compressed transfer bytes per route, request counts (`1 -> 8` on `/login`, `27` dashboard, `30` board, `28` doc editor), `domContentLoaded` (`143 -> 53.8 ms`), and `LCP` (`188 -> 112 ms`). Distinct from total disk build size across unused routes.

## 36. Fault Injection
- **What it is:** Deliberately injecting realistic failures (simulated PostgreSQL outages, forced socket disconnects, expired tokens mid-batch, graceful `SIGINT`/module shutdown while writes are queued, `degraded` `/health` dependency probes) in live integration/E2E tests (`phase4-reliability.integration.spec.ts`, `phase4-collaboration-races.integration.spec.ts`) rather than testing only happy paths.

## 37. Container Security
- **What it is:** Running minimal production images (`node:22-alpine`, `nginxinc/nginx-unprivileged`) under non-root UIDs (`USER node`, unprivileged Nginx `:8080`), separating build/migration CLI tooling (`migrator` stage + devDeps) from runtime images (`npm ci --omit=dev`), isolating Postgres/Redis on internal Docker networks without host port exposure, stripping `.env`/artifacts via `.dockerignore`, and hardening HTTP proxy headers (`nosniff`, `DENY`, CSRF/Cookie flags).
