# SyncSpace — System Architecture

> **Status:** Phase 4 Hardened & Benchmarked (Micro-batched durable CRDT persistence, staged FTS + conditional `pg_trgm` search with generated `search_vector` GIN indexes, route-based frontend code splitting, WCAG modal focus management, production Nginx reverse-proxy verification, and single-instance horizontal scaling evaluation). Phase 5 recruiter presentation pending.

## 1. High-Level System Diagram

```mermaid
flowchart LR
    Edge["Nginx Edge Reverse Proxy (:8080 prod / Vite :5173 dev)\n(SPA static assets, TLS/security headers,\n/api/ -> :3001, /socket.io/ Upgrade)"]
    Client["React 19 + Tiptap v3 + Yjs + dnd-kit\n(Lazy routes + In-memory JWT + HttpOnly Cookie\n+ YjsSocketProvider + WorkspaceSocketClient)"]
    API["NestJS 11 REST API (:3001/api/v1)\n(Auth, Users, Workspaces, Invitations, Docs/Versions,\nBoards/Tasks, Comments, Notifications, Activity, Staged Search)"]
    WS["NestJS Socket.IO Gateway (:3001/collaboration)\n(doc:<id>, board:<id>, user:<id> rooms;\nMicro-Batched DocumentRoomManager, Redis Presence)"]
    PG[("PostgreSQL 16 (Internal :5432)\n(Prisma 7 + Yjs batch logs + FOR UPDATE locks +\nStored search_vector GIN + pg_trgm indexes)")]
    Redis[("Redis 7 (Internal :6379 prod / :6380 dev)\n(Health + Ephemeral Presence Hashes with 90s TTL)")]

    Client --> Edge
    Edge -->|"HTTP /REST + Bearer JWT + Cookie"| API
    Edge <-->|"Socket.IO /collaboration (JWT Handshake)"| WS
    API --> PG
    API --> Redis
    WS --> PG
    WS --> Redis
```

## 2. Backend Module & Request Pipeline

Every HTTP request passes through:
1. `helmet()` security headers + `cookieParser()` + CORS (`CORS_ORIGIN`, `credentials: true`).
2. `RequestIdMiddleware` (`backend/src/common/middleware/request-id.middleware.ts`): assigns/echoes `X-Request-Id` and logs structured JSON timing metrics.
3. Global `ThrottlerGuard` (with stricter `@Throttle` limits on `/auth/register`, `/auth/login`, `/auth/refresh`).
4. Global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`).
5. Route guards: `JwtAuthGuard`, `CsrfOriginGuard`, `WorkspaceMemberGuard`, `WorkspacePermissionsGuard`.
6. Global `AllExceptionsFilter` (`backend/src/common/filters/all-exceptions.filter.ts`): normalizes HTTP and Prisma (`P2002`, `P2025`, `P2003`) errors without leaking stack traces.

## 3. Authentication & Multi-Tab Refresh Coordination

```mermaid
sequenceDiagram
    participant T1 as Browser Tab 1
    participant T2 as Browser Tab 2
    participant API as AuthController / AuthService
    participant DB as PostgreSQL (refresh_tokens)

    T1->>API: POST /api/v1/auth/login (email, password)
    API->>DB: Verify Argon2id hash; insert SHA-256(refresh) + familyId
    API-->>T1: JSON { accessToken (15m), user } + HttpOnly cookie (7d)
    Note over T1,T2: On 401 expiry, frontend uses single-flight promise + navigator.locks + BroadcastChannel
    T1->>API: POST /api/v1/auth/refresh (Cookie + X-Requested-With: SyncSpace)
    API->>DB: Atomic $transaction: lookup SHA-256(token)
    alt Token valid & unrevoked
        API->>DB: Mark old token revoked + replacedById; insert new token in same familyId
        API-->>T1: New accessToken + rotated HttpOnly cookie
        T1-->>T2: BroadcastChannel('syncspace-auth') pushes new accessToken
    else Reuse detected (revokedAt != null)
        API->>DB: Revoke all tokens in familyId
        API-->>T1: 401 Unauthorized (session terminated)
    end
```

## 4. Multi-Tenant RBAC Enforcement Flow

1. `JwtAuthGuard` verifies the Bearer access token and loads the user record from PostgreSQL.
2. `WorkspaceMemberGuard` validates `:workspaceId` as a UUID and queries `workspace_members` (`workspaceId_userId`) live in PostgreSQL on every request—role downgrades or member removals take effect immediately without waiting for JWT expiration.
3. `WorkspacePermissionsGuard` checks the required `WorkspacePermission[]` against the centralized `ROLE_PERMISSIONS` matrix (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
4. Service-layer atomic `$transaction` checks enforce hierarchy rules (`canInviteRole`, `canChangeMemberRole`, `canRemoveMember`, `transferOwnership`) and prevent last-owner removal or privilege escalation.

## 5. Phase 2 — Real-Time Collaborative Editing Architecture

### 5.1 WebSocket Lifecycle & Namespace Authentication (`ISS-004` / `ADR-006`)

1. `CollaborationGateway` mounts Socket.IO on namespace `/collaboration` (`maxHttpBufferSize: 512 KB`, `CORS_ORIGIN` checked against allowlist).
2. In `afterInit(server: Namespace)`, `server.use(...)` validates `Origin`, extracts the Bearer JWT (`handshake.auth.token` or `Authorization` header), verifies signature & expiration via `CollaborationAuthService`, and loads `User` from PostgreSQL **before** Socket.IO emits `connect` to the client (`ISS-004`).
3. On `document:join`, the server queries `WorkspaceMember` live in PostgreSQL (`authorizeDocumentJoin`), acquires the active document room via single-flight initialization (`DocumentRoomManager.getOrLoadRoom`), joins the Socket.IO room, computes a minimal `Y.encodeStateAsUpdate(room.doc, clientStateVector)` sync diff, records presence in Redis (`PresenceService`), and emits `document:sync-response`.

```mermaid
sequenceDiagram
    participant C as YjsSocketProvider (React)
    participant GW as CollaborationGateway (/collaboration)
    participant RM as DocumentRoomManager (In-Memory Y.Doc)
    participant PG as PostgreSQL (document_updates)
    participant R as Redis (presence Hash + TTL)

    C->>GW: Socket.IO handshake (auth: { token })
    GW->>GW: server.use() verifies Origin & JWT -> attach authSession
    GW-->>C: connect
    C->>GW: document:join { documentId, stateVector, yjsClientId }
    GW->>PG: Live WorkspaceMember check + load compacted yjsState + updates
    GW->>R: HSET syncspace:presence:<docId> <socketId> + EXPIRE 90s
    GW-->>C: document:sync-response { generation, role, update, stateVector }
    C->>GW: document:update { documentId, update, clientUpdateId, generation }
    GW->>PG: Bounded micro-batch (2 ms / 64): single JOIN RBAC + previewDoc + batch INSERT
    GW-->>C: document:update-ack { clientUpdateId, updateId, persisted: true }
    GW-->>C: Broadcast document:update { generation, update } to peer sockets
```

### 5.2 CRDT Room Management, Micro-Batched Group Commits & Compaction (`ADR-007`, `ADR-008`, `ADR-016`)

- **Micro-Batched Room Engine (`DocumentRoomManager`):** Maintains one authoritative `Y.Doc` per active document room with single-flight loading (`initPromises`), a `15 s` idle eviction timer after the last socket leaves, a `256 KB` max update size limit, malformed update rejection, duplicate-diff filtering (`Y.diffUpdate`), and a `200`-item bounded pending queue per document (`COLLAB_PERSIST_MODE=batched|sequential`, default `batched` with `COLLAB_BATCH_WINDOW_MS=2` and `COLLAB_BATCH_MAX_SIZE=64`).
- **Staged Preview Validation & Group-Commit Durability:** Before committing a batch, `DocumentRoomManager` clones the authoritative `room.doc` into an ephemeral `previewDoc` and applies valid candidate updates sequentially; individual malformed frames are rejected without aborting sibling batch items. `CollaborationAuthService.getBatchCommitAuthState` validates live membership (`CONTENT_WRITE`) and unarchived document status in a single SQL `JOIN` (`user_id` + `document_id`) rather than issuing per-update queries. `DocumentPersistenceService.appendUpdatesBatch` inserts all accepted updates via `createManyAndReturn` inside a single PostgreSQL `prisma.$transaction`, acquires `SELECT ... FOR UPDATE` row locks during compaction and restoration, and only advances `room.doc`, emits `document:update-ack`, and broadcasts `document:update` after durable commit succeeds. On batch failure, `room.doc` remains clean (uncontaminated by candidate state) and `PERSISTENCE_FAILED` triggers room eviction and clean reload on rejoin. Graceful shutdown (`onModuleDestroy`) flushes active pending batches before disconnecting Prisma/Redis.
- **Debounced Bounded Compaction (`P4-02`):** Compaction (`COMPACTION_UPDATE_THRESHOLD = 50`) runs debounced (`200 ms`, immediately above `4x` threshold) serialized through `room.compactionPromise`, so `restoreVersion` waits on in-flight compactions cleanly without race corruption.
- **Version Restoration (`ADR-010`, `P4-03`):** `restoreVersion` creates an automatic pre-restore backup snapshot, replaces `documents.yjsState` inside a transaction while incrementing `documents.generation`, updates the live room (evicting queued stale writes), and broadcasts `document:restored { generation, restoredFromVersionNumber, stateUpdate }` so clients recreate a fresh `Y.Doc` rather than merging deleted text back into a single CRDT doc.

### 5.3 Live RBAC Revocation & Ephemeral Presence (`ADR-009`, `P4-03`)

- Every incoming `document:update` and batch commit checks live PostgreSQL membership (`CONTENT_WRITE`) and session validity (`user.sessions_revoked` on `logoutAll` / password change, `document.archive_changed` on archive/delete).
- `WorkspacesService`, `AuthService`, `UsersService`, and `DocumentsService` emit in-process lifecycle events via `CollaborationEventsService`; `CollaborationGateway` immediately notifies or disconnects affected active sockets (`document:role-updated`, `document:access-revoked`, `document:deleted`, `document:archive-changed`) and tears down unauthorized room access/presence.
- `PresenceService` stores JSON presence metadata in per-document Redis Hashes (`syncspace:presence:<documentId>`) with a `90 s` key TTL refreshed on activity and cleaned up on disconnect/removal. Yjs Awareness frames (`8 KB` max) carry live peer cursor positions and names in the Tiptap editor (`CollaborationCaret`).

## 6. Phase 3 — Productivity, Board Concurrency, Notifications & Search Architecture

### 6.1 Kanban Boards, Ordering & Transactional Concurrency (`ADR-011`)

- **`BoardsModule` (`BoardsService`):** Enforces workspace membership & permissions (`WORKSPACE_READ` / `CONTENT_WRITE` / `OWNER|ADMIN` board deletion). Creating a board atomically seeds 5 default columns spaced by `POSITION_STEP = 1024`.
- **Deterministic Column Row Locking & Optimistic Versioning:** `moveTask` runs inside `prisma.$transaction`, acquires deterministic ascending column row locks (`SELECT id FROM "board_columns" WHERE id IN (...) ORDER BY id ASC FOR UPDATE`) to prevent cross-column AB/BA deadlocks under simultaneous opposite-direction moves (verified across the concurrent move integration tests in `phase3-productivity.integration.spec.ts`), revalidates live `WorkspaceMember` `CONTENT_WRITE` permission inside the transaction, enforces optional `expectedVersion` (`409 Conflict` returning `latestTask` via `AllExceptionsFilter`), computes midpoint integer positions, and rebalances the target column deterministically whenever adjacent spacing shrinks to `<= 1`.
- **Safe Column Deletion & Explicit Completion:** Deleting a non-empty column requires a same-board `moveToColumnId`; explicit `completedAt` timestamps track task completion accurately regardless of custom column titles.

### 6.2 Real-Time Board Sync, Notifications & Comments/Mentions (`ADR-012`, `ADR-013`, `ADR-014`)

- **Authenticated Multi-Room Socket.IO (`CollaborationGateway`):** On verified connection, each socket joins `user:<userId>`. Clients subscribe to boards via `board:join` (authorized live against `WorkspaceMember`). `BoardsModule`, `CommentsModule`, and `WorkspacesModule` emit post-commit events (`emitCommitted`) via `CollaborationEventsService`, broadcasting `board:event`, `notification:new/read/read-all`, `comment:event`, `board:role-updated`, and `board:access-revoked`.
- **Durable Notifications (`NotificationsService`):** Written inside the triggering Prisma transaction using `createMany({ skipDuplicates: true })` + unique `dedupeKey` (`INSERT ... ON CONFLICT DO NOTHING`) so idempotent retries never abort SQL transactions. Read queries filter via `workspace.members.some({ userId })` so removed members immediately stop seeing restricted workspace alerts.
- **Unified Comments & Mentions (`CommentsService`):** Handles polymorphic `documentId` and `taskId` threads, replies, resolve/reopen, and `@[Display Name](uuid)` mention extraction validated strictly against live `workspace_members` rows (filtering invalid/cross-workspace targets and self-mentions).

### 6.3 PostgreSQL Full-Text & Trigram Search (`ADR-015`, `ADR-017`)

- **`SearchModule` (`SearchService`):** Supports `SEARCH_MODE=optimized|legacy` (default `optimized`). Migration `20261209000000_phase4_search_optimization` stores generated `tsvector` columns (`search_vector` with weighted `A` title/name + `B` plainText/description) backed by GIN indexes (`documents_search_vector_gin_idx`, `boards_search_vector_gin_idx`, `tasks_search_vector_gin_idx`).
- **Staged Execution Plan:** Stage 1 executes a single CTE scalar InitPlan `search_vector @@ (SELECT tsq FROM fts_query)` combining stemmed English `plainto_tsquery` + prefix queries via `buildSafePrefixTsQuery`, enabling PostgreSQL Bitmap Index Scans instead of sequential scans. Stage 2 invokes `SET LOCAL pg_trgm.similarity_threshold = 0.25` with indexed `%` trigram and `ILIKE` matching only as a conditional typo/substring fallback when Stage 1 returns fewer than `limit` hits. Stage 3 evaluates `ts_headline(..., 'StartSel="", StopSel=""')` solely over the final shortlisted `<= limit` rows.
- **Synchronous Freshness:** Yjs document persistence updates `documents.plainText` synchronously inside the batch commit transaction, automatically updating PostgreSQL's generated `search_vector` column so edits are immediately searchable.

## 7. Phase 4 Frontend, Containerization & Horizontal Scaling Evaluation (`ADR-018`, `ADR-019`)

### 7.1 Frontend Route Code-Splitting & Accessibility (`P4-09`, `P4-12`)

- **Lazy Route Chunks & Vendor Grouping:** `frontend/src/App.tsx` wraps secondary routes (`DocumentEditorPage`, `BoardDetailPage`, `CommandSearchModal`, settings, activity, notifications) in `React.lazy` + `Suspense` guarded by `ChunkErrorBoundary`. `frontend/vite.config.ts` uses Vite 8 `build.rolldownOptions.output.codeSplitting.groups` to isolate `react-vendor`, `tiptap-yjs`, `dnd-kit`, and `socket-io`, reducing `/login` initial JS from `318.98 KiB` gzip to `99.23 KiB` gzip.
- **Keyboard & Focus Management:** `useFocusTrap.ts` captures the trigger element before DOM commit (`data-autofocus` instead of native HTML `autoFocus`), wraps `Tab`/`Shift+Tab` inside modals, restores focus cleanly on `Escape`, pairs with `aria-live="polite"` sync banners in `DocumentEditorPage`, and respects `prefers-reduced-motion`.

### 7.2 Production-Like Container Topology (`P4-13`)

- **Multi-Stage Non-Root Build (`backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.prod.yml`, `docker-compose.prod.local.yml`):** `postgres` and `redis` reside strictly on an internal Docker bridge network (`internal: true`) with zero host ports exposed; `migrator` executes `prisma migrate deploy --config prisma7.config.ts` prior to backend startup; `backend` runs strictly as `USER node` with `npm ci --omit=dev` (Swagger disabled by default via `SWAGGER_ENABLED=false`); `frontend` uses unprivileged `nginxinc/nginx-unprivileged:1.27-alpine` on port `8080`, proxying `/api/` and `/socket.io/` (WebSocket Upgrade) to `backend:3001` with security headers (`X-Content-Type-Options`, `X-Frame-Options`). `docker-compose.prod.yml` defaults `COOKIE_SECURE=true`, while `docker-compose.prod.local.yml` explicitly sets `COOKIE_SECURE=false` for unencrypted `http://localhost:8080` smoke checks. Note: full multi-container Docker image builds remain unverified on this host due to Docker Desktop's local TLS proxy (`ISS-010` / `TD-009`).

### 7.3 Single-Instance Boundary & Horizontal Scaling Evaluation (`P4-16`)

SyncSpace intentionally runs as a **single active NestJS collaboration node** in Phases 2–4:
- **Hard Constraint:** `DocumentRoomManager` holds authoritative per-document `Y.Doc` instances, monotonic update batch queues, and compaction locks in single-process memory. Deploying 2+ backend replicas behind a round-robin load balancer would allow two rooms for the same `documentId` to diverge prior to PostgreSQL compaction and cause missed peer broadcasts or conflicting version restorations.
- **Scale Envelope:** On one Node process, group commits + single-SQL auth checks sustain `~209.6` durable updates/s across 50 active editors (`33.63 ms` server p50 ack, `~217 MB` RSS), which is ample for single-team workspace workloads.
- **Documented Multi-Instance Path (Deferred beyond Phase 4):** Scaling beyond one backend instance requires (1) `@socket.io/redis-adapter` + Redis Pub/Sub for cross-pod `board:`, `user:`, and `doc:` broadcasts, (2) document-affinity sticky routing (`consistent hashing` on `documentId` via proxy/ingress) or Redis Streams + distributed per-document lease locks (`Redlock`/Postgres advisory locks) so only one worker owns an active `Y.Doc` at a time, and (3) Redis-backed storage for `@nestjs/throttler` (`TD-004`).

## 8. Remaining Known Architectural Limitations

- **Single-node collaboration runtime (`TD-004`, `TD-005`):** In-memory `DocumentRoomManager` and default `@nestjs/throttler` storage restrict backend replicas to `1` until distributed room routing/leases are added (`ADR-019`).
- **Docker Hub Registry TLS Pull Blocker (Local Environment):** Multi-stage builds cleanly pass `docker compose -f docker-compose.prod.yml config --quiet`, and live `nginx:latest` + production `node dist/main` smoke checks pass on `:8080`, while pulling external base images (`node:22-alpine`, `nginxinc/nginx-unprivileged:1.27-alpine`) locally encounters `x509: certificate signed by unknown authority` at Docker Desktop's local proxy (`http.docker.internal:3128`).
- **Deferred Scope:** Selection-anchored inline Tiptap/Yjs comments, durable IndexedDB multi-session offline editing, and file attachments remain outside Phases 1–4 scope.
