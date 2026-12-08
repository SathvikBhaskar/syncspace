# SyncSpace — System Architecture

> **Status:** Phase 3 Verified (Foundation, Auth, Workspaces, RBAC, Invitations, Hierarchical Documents, Yjs CRDT + Socket.IO Real-Time Collaboration, Redis Presence, Version History & Restoration, Kanban Boards, Concurrent Task Reordering, Real-Time Board/Notification Sync, Comments & `@mentions`, Activity History, and PostgreSQL FTS + Trigram Search). Phase 4 polish & optimization pending.

## 1. High-Level System Diagram

```mermaid
flowchart LR
    Client["React 19 + Tiptap v3 + Yjs + dnd-kit (:5173)\n(In-memory JWT + HttpOnly Refresh Cookie\n+ YjsSocketProvider + WorkspaceSocketClient)"]
    API["NestJS 11 REST API (:3001/api/v1)\n(Auth, Users, Workspaces, Invitations, Docs/Versions,\nBoards/Tasks, Comments, Notifications, Activity, Search)"]
    WS["NestJS Socket.IO Gateway (:3001/collaboration)\n(doc:<id>, board:<id>, user:<id> rooms;\nDocumentRoomManager, Presence, Commit-Triggered Events)"]
    PG[("PostgreSQL 16 (:5432)\n(Prisma 7 + Yjs logs + Kanban + Comments +\nNotifications + Activity + FTS/pg_trgm GIN indexes)")]
    Redis[("Redis 7 (:6380)\n(Health + Ephemeral Presence Hashes with 90s TTL)")]

    Client -->|"HTTP / REST + Bearer JWT + Cookie"| API
    Client <-->|"Socket.IO /collaboration (JWT Handshake)"| WS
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
    GW->>PG: Live role check (CONTENT_WRITE) -> persistQueue -> INSERT document_updates
    GW-->>C: document:update-ack { clientUpdateId, updateId, persisted: true }
    GW-->>C: Broadcast document:update { generation, update } to peer sockets
```

### 5.2 CRDT Room Management, Durability & Compaction (`ADR-007`, `ADR-008`)

- **Room Engine (`DocumentRoomManager`):** Maintains one authoritative `Y.Doc` per active document room with single-flight loading (`initPromises`), a `15 s` idle eviction timer after the last socket leaves, a `256 KB` max update size limit, malformed update rejection, duplicate-diff filtering (`Y.diffUpdate`), and a `200`-item bounded sequential `persistQueue` per document.
- **Durability Before Ack:** `DocumentPersistenceService.appendUpdate` commits each binary Yjs update into `document_updates` **before** emitting `document:update-ack` or broadcasting to peers. On DB failure, `PERSISTENCE_FAILED` is emitted and the room is evicted so clean persisted state is reloaded on rejoin rather than leaving unpersisted state in memory.
- **Bounded Compaction:** Whenever uncompacted update rows reach `COMPACTION_UPDATE_THRESHOLD = 50`, `compactUpdates` executes an atomic `prisma.$transaction` that folds rows up to `maxId` into `documents.yjsState` + extracted `plainText` (`Y.XmlText.toDelta()`) and deletes only `id <= maxId` so concurrent updates remain untouched.
- **Version Restoration (`ADR-010`):** `restoreVersion` creates an automatic pre-restore backup snapshot, replaces `documents.yjsState` inside a transaction while incrementing `documents.generation`, updates the live room (evicting queued stale writes), and broadcasts `document:restored { generation, restoredFromVersionNumber, stateUpdate }` so clients recreate a fresh `Y.Doc` rather than merging deleted text back into a single CRDT doc.

### 5.3 Live RBAC Revocation & Ephemeral Presence (`ADR-009`)

- Every incoming `document:update` checks live PostgreSQL membership via `CollaborationAuthService.getLiveRole` (`CONTENT_WRITE`).
- `WorkspacesService` emits in-process lifecycle events via `CollaborationEventsService` on member role updates, removals, and document deletion; `CollaborationGateway` immediately notifies affected active sockets (`document:role-updated`, `document:access-revoked`, `document:deleted`) and tears down unauthorized room access/presence.
- `PresenceService` stores JSON presence metadata in per-document Redis Hashes (`syncspace:presence:<documentId>`) with a `90 s` key TTL refreshed on activity and cleaned up on disconnect/removal. Yjs Awareness frames (`8 KB` max) carry live peer cursor positions and names in the Tiptap editor (`CollaborationCaret`).

## 6. Phase 3 — Productivity, Board Concurrency, Notifications & Search Architecture

### 6.1 Kanban Boards, Ordering & Transactional Concurrency (`ADR-011`)

- **`BoardsModule` (`BoardsService`):** Enforces workspace membership & permissions (`WORKSPACE_READ` / `CONTENT_WRITE` / `OWNER|ADMIN` board deletion). Creating a board atomically seeds 5 default columns spaced by `POSITION_STEP = 1024`.
- **Deadlock-Free Move Locking & Optimistic Versioning:** `moveTask` runs inside `prisma.$transaction`, acquires deterministic row locks (`SELECT id FROM "board_columns" WHERE id IN (...) ORDER BY id ASC FOR UPDATE`) to eliminate AB/BA deadlocks under simultaneous opposite-direction moves, revalidates live `WorkspaceMember` `CONTENT_WRITE` permission inside the transaction, enforces optional `expectedVersion` (`409 Conflict` returning `latestTask` via `AllExceptionsFilter`), computes midpoint integer positions, and rebalances the target column deterministically whenever adjacent spacing shrinks to `<= 1`.
- **Safe Column Deletion & Explicit Completion:** Deleting a non-empty column requires a same-board `moveToColumnId`; explicit `completedAt` timestamps track task completion accurately regardless of custom column titles.

### 6.2 Real-Time Board Sync, Notifications & Comments/Mentions (`ADR-012`, `ADR-013`, `ADR-014`)

- **Authenticated Multi-Room Socket.IO (`CollaborationGateway`):** On verified connection, each socket joins `user:<userId>`. Clients subscribe to boards via `board:join` (authorized live against `WorkspaceMember`). `BoardsModule`, `CommentsModule`, and `WorkspacesModule` emit post-commit events (`emitCommitted`) via `CollaborationEventsService`, broadcasting `board:event`, `notification:new/read/read-all`, `comment:event`, `board:role-updated`, and `board:access-revoked`.
- **Durable Notifications (`NotificationsService`):** Written inside the triggering Prisma transaction using `createMany({ skipDuplicates: true })` + unique `dedupeKey` (`INSERT ... ON CONFLICT DO NOTHING`) so idempotent retries never abort SQL transactions. Read queries filter via `workspace.members.some({ userId })` so removed members immediately stop seeing restricted workspace alerts.
- **Unified Comments & Mentions (`CommentsService`):** Handles polymorphic `documentId` and `taskId` threads, replies, resolve/reopen, and `@[Display Name](uuid)` mention extraction validated strictly against live `workspace_members` rows (filtering invalid/cross-workspace targets and self-mentions).

### 6.3 PostgreSQL Full-Text & Trigram Search (`ADR-015`)

- **`SearchModule` (`SearchService`):** Queries across active (non-archived) workspace documents, boards, and tasks using parameterized `$queryRaw` combining `to_tsvector('english', ...)` / `plainto_tsquery`, `ts_rank_cd` relevance ranking, `ts_headline(..., 'StartSel="", StopSel=""')` snippets, and `pg_trgm` `similarity()` / `ILIKE` matching backed by GIN indexes (`documents_fts_gin_idx`, `boards_fts_gin_idx`, `tasks_fts_gin_idx`, `documents_title_trgm_idx`, `boards_name_trgm_idx`, `tasks_title_trgm_idx`).
- **Synchronous Freshness:** Yjs document persistence updates `documents.plainText` synchronously in the write transaction, making committed document edits immediately searchable.

## 7. Known Architectural Limitations (Phase 3 Baseline)

- Single-node NestJS process with in-memory `@nestjs/throttler` storage (`TD-004`) and local `DocumentRoomManager` / `CollaborationEventsService` / Socket.IO rooms (`TD-005` — horizontal multi-node WebSocket scaling requires a Redis Streams / `@socket.io/redis-adapter` layer in Phase 4).
- Search `OR`-combined `plainto_tsquery` + `ILIKE` + `similarity()` queries scale to `142.06 ms` p50 at 1,500 items (`TD-008`), earmarked for Phase 4 generated `tsvector` + staged query-plan optimization alongside `DocumentRoomManager` micro-batching and frontend bundle splitting (`TD-007`).
- Selection-anchored inline Tiptap/Yjs comments and file attachments (`F-16`) remain outside Phase 3 scope.
