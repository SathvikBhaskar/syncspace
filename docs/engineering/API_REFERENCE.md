# SyncSpace — API Reference

> **Base URL (local):** `http://localhost:3001/api/v1`  
> **Swagger / OpenAPI UI:** `http://localhost:3001/api/docs` (JSON spec: `/api/docs-json`) — enabled automatically when `NODE_ENV !== 'production'`, disabled by default in production (`docker-compose.prod.yml` sets `SWAGGER_ENABLED=false`) unless explicitly overridden via `SWAGGER_ENABLED=true`.

## Common Conventions

- **Validation:** Global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`). Unknown/mass-assigned properties return `400 Bad Request`.
- **Error Envelope (`AllExceptionsFilter`):**
  ```json
  {
    "statusCode": 400,
    "error": "Bad Request",
    "message": "Invalid workspaceId parameter",
    "timestamp": "2026-12-08T16:52:00.000Z",
    "path": "/api/v1/workspaces/not-a-uuid",
    "requestId": "6d3f1272-..."
  }
  ```
- **Correlation Header:** `X-Request-Id` is echoed or generated on every HTTP response.

---

## Health (`/api/v1/health`)

| Method | Path | Auth | Success | Errors | Description |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public (`@SkipThrottle`) | `200` `{ status: 'ok', services: { database: 'up', redis: 'up' } }` | `503` `{ status: 'degraded', ... }` | Verifies live PostgreSQL (`SELECT 1`) and Redis (`PING`) connectivity. |

---

## Authentication (`/api/v1/auth`)

- Cookie name: `syncspace_refresh_token` (`HttpOnly`, `SameSite=Lax`, `Secure` in production, `path: /api/v1/auth`).
- Cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) require `X-Requested-With: SyncSpace` and an allowed `Origin` (if `Origin` header is present) via `CsrfOriginGuard`.

| Method | Path | Auth / Guards | Request Body / Notes | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | Public + Throttle | `{ email, name (2..80), password (8..128, upper+lower+digit) }` | `201` `{ accessToken, user }` + cookie, `400`, `409` |
| `POST` | `/auth/login` | Public + Throttle | `{ email, password }` | `200` `{ accessToken, user }` + cookie, `400`, `401` |
| `POST` | `/auth/refresh` | `CsrfOriginGuard` + Cookie | Rotates cookie token atomically; revokes family on reuse | `200` `{ accessToken, user }` + rotated cookie, `401`, `403` |
| `POST` | `/auth/logout` | `CsrfOriginGuard` + Cookie | Revokes current refresh token & clears cookie | `200` `{ success: true }`, `403` |
| `POST` | `/auth/logout-all` | `JwtAuthGuard` | Revokes all active refresh tokens for current user | `200` `{ revokedSessions }`, `401` |
| `GET` | `/auth/me` | `JwtAuthGuard` | Returns authenticated user profile | `200` `User`, `401` |

---

## Users (`/api/v1/users`)

| Method | Path | Auth | Request Body | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/users/me` | `JwtAuthGuard` | — | `200` `User`, `401` |
| `PATCH` | `/users/me` | `JwtAuthGuard` | `{ name?, avatarColor? (#RRGGBB), avatarUrl? (http/https or null) }` | `200` `User`, `400`, `401` |
| `PATCH` | `/users/me/password` | `JwtAuthGuard` | `{ currentPassword, newPassword }` — revokes all active refresh sessions & clears cookie | `200` `{ success: true, revokedSessions }`, `400`, `401` |

---

## Workspaces & RBAC (`/api/v1/workspaces`)

All `:workspaceId` routes use `WorkspaceMemberGuard`, which validates UUID format and queries `workspace_members` in PostgreSQL live on every request.

| Method | Path | Required Permission / Role | Request Body | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/workspaces` | `JwtAuthGuard` | `{ name (2..80), description? (<=500) }` | `201` `Workspace`, `400`, `401` |
| `GET` | `/workspaces` | `JwtAuthGuard` | Lists only workspaces where user is a member | `200` `Workspace[]`, `401` |
| `GET` | `/workspaces/:workspaceId` | `WORKSPACE_READ` (All members) | — | `200` `Workspace`, `400`, `403` |
| `PATCH` | `/workspaces/:workspaceId` | `WORKSPACE_UPDATE` (`OWNER`, `ADMIN`) | `{ name?, description? }` | `200` `Workspace`, `400`, `403` |
| `DELETE` | `/workspaces/:workspaceId` | `WORKSPACE_DELETE` (`OWNER` only) | — | `200` `{ deleted: true, id }`, `403` |
| `GET` | `/workspaces/:workspaceId/members` | `MEMBERS_READ` (All members) | — | `200` `WorkspaceMember[]`, `403` |
| `PATCH` | `/workspaces/:workspaceId/members/:memberId` | `MEMBERS_UPDATE_ROLE` (`OWNER` / `ADMIN` restricted) | `{ role: 'ADMIN' \| 'EDITOR' \| 'VIEWER' }` | `200` `WorkspaceMember`, `400`, `403`, `404` |
| `DELETE` | `/workspaces/:workspaceId/members/:memberId` | Member (`canRemoveMember`: non-owner self-leave or `OWNER`/`ADMIN` rules; last-owner blocked) | — | `200` `{ removed: true, id }`, `400`, `403`, `404` |
| `POST` | `/workspaces/:workspaceId/transfer-ownership` | `OWNERSHIP_TRANSFER` (`OWNER` only) | `{ newOwnerUserId: UUID }` | `200` `{ workspaceId, previousOwnerId, newOwnerUserId }`, `400`, `403`, `404` |

---

## Team Invitations (`/api/v1/.../invitations`)

| Method | Path | Required Permission / Auth | Request Body / Notes | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/workspaces/:workspaceId/invitations` | `MEMBERS_INVITE` (`OWNER`: `ADMIN\|EDITOR\|VIEWER`; `ADMIN`: `EDITOR\|VIEWER`) | `{ email, role }`; returns one-time `token` and `inviteUrl` | `201`, `400`, `403`, `409` |
| `GET` | `/workspaces/:workspaceId/invitations` | `MEMBERS_INVITE` (`OWNER`, `ADMIN`) | Lists active `PENDING` invitations (excludes `tokenHash`) | `200`, `403` |
| `DELETE` | `/workspaces/:workspaceId/invitations/:invitationId` | `MEMBERS_INVITE` (`OWNER`, `ADMIN`) | Marks pending invitation `REVOKED` | `200`, `400`, `403`, `404` |
| `POST` | `/invitations/accept` | `JwtAuthGuard` | `{ token }` — verifies expiry, status, and recipient email match | `200`, `400`, `403`, `404`, `409` |

---

## Documents & Version History (`/api/v1/...`)

All document routes require `JwtAuthGuard`. Workspace-scoped routes enforce `WorkspaceMemberGuard` and `WorkspacePermissionsGuard`; document-scoped routes resolve workspace membership and permissions via `DocumentsService`.

| Method | Path | Required Permission | Request Body / Notes | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/workspaces/:workspaceId/documents` | `CONTENT_WRITE` | `{ title (1..160), parentId? }` — validates same-workspace parent | `201` `Document`, `400`, `403`, `404` |
| `GET` | `/workspaces/:workspaceId/documents` | `WORKSPACE_READ` | Query `?includeArchived=true\|false` | `200` `Document[]`, `403` |
| `GET` | `/workspaces/:workspaceId/documents/tree` | `WORKSPACE_READ` | Query `?includeArchived=true\|false`; hierarchical tree | `200` `DocumentTreeNode[]`, `403` |
| `GET` | `/documents/:documentId` | `WORKSPACE_READ` | Includes caller `myRole` and metadata (excludes raw `yjsState`) | `200` `Document`, `400`, `403`, `404` |
| `PATCH` | `/documents/:documentId` | `CONTENT_WRITE` | `{ title }` | `200` `Document`, `400`, `403`, `404` |
| `POST` | `/documents/:documentId/move` | `CONTENT_WRITE` | `{ parentId: UUID \| null }` — prevents self/descendant cycles | `200` `Document`, `400`, `403`, `404` |
| `POST` | `/documents/:documentId/archive` | `CONTENT_WRITE` | Sets `isArchived = true` and `archivedAt` timestamp | `200` `Document`, `403`, `404` |
| `POST` | `/documents/:documentId/restore` | `CONTENT_WRITE` | Restores archived document (unlinks parent if parent archived) | `200` `Document`, `403`, `404` |
| `DELETE` | `/documents/:documentId` | `DOCUMENTS_DELETE` (`OWNER`, `ADMIN`) | Permanently deletes document & children; notifies active sockets | `200` `{ deleted: true, id }`, `403`, `404` |
| `POST` | `/documents/:documentId/versions` | `CONTENT_WRITE` | `{ label? (<=120) }` — saves compacted Yjs snapshot as next `versionNumber` | `201` `DocumentVersion`, `400`, `403`, `404` |
| `GET` | `/documents/:documentId/versions` | `WORKSPACE_READ` | Lists version history ordered descending by `versionNumber` | `200` `DocumentVersion[]`, `403`, `404` |
| `GET` | `/documents/:documentId/versions/:versionId` | `WORKSPACE_READ` | Version metadata + `plainText` preview | `200` `DocumentVersionDetail`, `403`, `404` |
| `POST` | `/documents/:documentId/versions/:versionId/restore` | `CONTENT_WRITE` | Auto-snapshots current state, restores `yjsState`, increments `generation`, broadcasts `document:restored` | `200` `{ restoredFromVersionNumber, generation, ... }`, `403`, `404` |

---

## Real-Time Collaboration WebSocket (`/collaboration` Socket.IO Namespace)

- **URL:** `ws://localhost:3001/collaboration` (HTTP origin validated against `CORS_ORIGIN`).
- **Handshake Auth:** `auth: { token: "<accessJwt>" }` or `Authorization: Bearer <accessJwt>` header checked in `afterInit` `server.use(...)` middleware (`ORIGIN_FORBIDDEN` / `AUTH_REQUIRED` errors disconnect before `connect`).

### Client -> Server Events

| Event | Payload | Authorization / Validation |
| :--- | :--- | :--- |
| `document:join` | `{ documentId: UUID, stateVector?: Uint8Array, yjsClientId?: number }` | Live `WorkspaceMember` check; loads/joins room & upserts Redis presence |
| `document:leave` | `{ documentId: UUID }` | Leaves Socket.IO room, cleans Redis presence, broadcasts `presence:leave` |
| `document:sync-request` | `{ documentId: UUID, stateVector?: Uint8Array }` | Must be joined; returns delta diff & current `generation` |
| `document:update` | `{ documentId: UUID, update: Uint8Array (<=256 KB), clientUpdateId?, generation? }` | Revalidates live PG role (`CONTENT_WRITE`); `<=60/s` rate limit; checks generation match before persisting to PG |
| `presence:update` | `{ documentId: UUID, yjsClientId?: number, awarenessUpdate?: Uint8Array (<=8 KB) }` | Must be joined; `<=30/s` rate limit; refreshes Redis 90s TTL & relays awareness |

### Server -> Client Events

| Event | Payload | Purpose |
| :--- | :--- | :--- |
| `document:sync-response` | `{ documentId, generation, role, isArchived, update, stateVector }` | Initial join/resync Yjs state diff and active generation |
| `document:update` | `{ documentId, generation, update, authorId }` | Broadcasts committed peer CRDT update to room excluding sender |
| `document:update-ack` | `{ documentId, clientUpdateId, updateId, generation, duplicate, persisted: true }` | Confirms durable PostgreSQL commit for sender's `clientUpdateId` |
| `document:restored` | `{ documentId, generation, restoredFromVersionNumber, stateUpdate }` | Signals active editors to swap to a fresh `Y.Doc` at the restored generation |
| `document:role-updated` | `{ documentId, workspaceId, role }` | Live notification when workspace member role changes (`EDITOR -> VIEWER` etc.) |
| `document:access-revoked` | `{ documentId, reason }` | Sent when membership is revoked or live role check finds removal; socket leaves room |
| `document:deleted` | `{ documentId, message }` | Sent before closing active sockets when document is permanently deleted |
| `presence:state` | `{ documentId, collaborators }` | Broadcasts current active room collaborators list |
| `presence:update` | `{ documentId, socketId, userId, name, avatarColor, role, yjsClientId?, awarenessUpdate? }` | Broadcasts collaborator cursor/awareness frame |
| `presence:leave` | `{ documentId, socketId, userId }` | Signals collaborator departure |
| `document:error` | `{ code, message, documentId?, clientUpdateId?, currentGeneration? }` | Error codes: `ORIGIN_FORBIDDEN`, `AUTH_REQUIRED`, `AUTH_EXPIRED`, `FORBIDDEN`, `INVALID_PAYLOAD`, `NOT_IN_ROOM`, `PAYLOAD_TOO_LARGE`, `MALFORMED_UPDATE`, `STALE_GENERATION`, `QUEUE_FULL`, `PERSISTENCE_FAILED`, `RATE_LIMITED`, `JOIN_FAILED` |

---

## Boards, Columns, Tasks & Dashboard (`/api/v1/...`)

All board/task routes require `JwtAuthGuard`. Workspace-prefixed routes enforce `WorkspaceMemberGuard` + `WorkspacePermissionsGuard`; item-scoped routes verify live workspace membership and permissions inside `BoardsService`.

| Method | Path | Required Permission | Request Body / Query / Notes | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/workspaces/:workspaceId/boards` | `CONTENT_WRITE` | `{ name, description?, columns? }` — creates starter columns (`1024..5120`) if omitted | `201` `BoardDetail`, `400`, `403` |
| `GET` | `/workspaces/:workspaceId/boards` | `WORKSPACE_READ` | Query `?includeArchived=true\|false` | `200` `Board[]`, `403` |
| `GET` | `/workspaces/:workspaceId/tasks/mine` | `WORKSPACE_READ` | Tasks assigned to the caller across active boards | `200` `Task[]`, `403` |
| `GET` | `/workspaces/:workspaceId/dashboard` | `WORKSPACE_READ` | Genuine workspace metrics (`counts`, `recentDocs`, `boards`, `myTasks`, `upcomingDeadlines`, `recentActivity`, `unreadNotifications`) | `200` `DashboardSummary`, `403` |
| `GET` | `/boards/:boardId` | `WORKSPACE_READ` | Full board with ordered columns & tasks | `200` `BoardDetail`, `403`, `404` |
| `PATCH` | `/boards/:boardId` | `CONTENT_WRITE` | `{ name?, description? }` | `200` `Board`, `400`, `403`, `404` |
| `POST` | `/boards/:boardId/archive` | `CONTENT_WRITE` | Archives board (`isArchived = true`) | `200` `Board`, `403`, `404` |
| `POST` | `/boards/:boardId/restore` | `CONTENT_WRITE` | Restores archived board | `200` `Board`, `403`, `404` |
| `DELETE` | `/boards/:boardId` | `OWNER` or `ADMIN` | Permanently deletes board and disconnects/closes active board room | `200`, `403`, `404` |
| `POST` | `/boards/:boardId/columns` | `CONTENT_WRITE` | `{ name }` | `201` `BoardColumn`, `400`, `403`, `404` |
| `PATCH` | `/boards/:boardId/columns/:columnId` | `CONTENT_WRITE` | `{ name }` | `200` `BoardColumn`, `400`, `403`, `404` |
| `POST` | `/boards/:boardId/columns/reorder` | `CONTENT_WRITE` | `{ orderedColumnIds: UUID[] }` — atomic reorder across all active board columns | `200`, `400`, `403`, `404` |
| `DELETE` | `/boards/:boardId/columns/:columnId` | `CONTENT_WRITE` | Query `?moveToColumnId=UUID` required if column contains tasks | `200`, `400`, `403`, `404` |
| `POST` | `/boards/:boardId/tasks` | `CONTENT_WRITE` | `{ columnId, title, description?, priority?, labels?, dueDate?, assigneeId? }` | `201` `Task`, `400`, `403`, `404` |
| `PATCH` | `/tasks/:taskId` | `CONTENT_WRITE` | `{ title?, description?, priority?, labels?, dueDate?, assigneeId?, completed?, expectedVersion? }` (`409` includes `latestTask`) | `200` `Task`, `400`, `403`, `404`, `409` |
| `POST` | `/tasks/:taskId/move` | `CONTENT_WRITE` | `{ targetColumnId, beforeTaskId?, afterTaskId?, targetPosition?, expectedVersion? }` — row-locked + auto-rebalances gaps `<= 1` (`409` returns `latestTask`) | `200` `Task`, `400`, `403`, `404`, `409` |
| `POST` | `/tasks/:taskId/archive` | `CONTENT_WRITE` | Archives task | `200` `Task`, `403`, `404` |
| `POST` | `/tasks/:taskId/restore` | `CONTENT_WRITE` | Restores archived task | `200` `Task`, `403`, `404` |
| `DELETE` | `/tasks/:taskId` | `CONTENT_WRITE` | Permanently deletes task | `200`, `403`, `404` |

---

## Comments & Mentions (`/api/v1/...`)

| Method | Path | Required Permission | Notes | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/documents/:documentId/comments` | `WORKSPACE_READ` | Cursor-paginated comments + replies (`?limit=20&cursor=UUID`) | `200`, `403`, `404` |
| `POST` | `/documents/:documentId/comments` | `CONTENT_WRITE` | `{ body, parentId? }`; parses/validates `@[Name](uuid)` against workspace members | `201`, `400`, `403`, `404` |
| `GET` | `/tasks/:taskId/comments` | `WORKSPACE_READ` | Cursor-paginated task comments + replies (`?limit=20&cursor=UUID`) | `200`, `403`, `404` |
| `POST` | `/tasks/:taskId/comments` | `CONTENT_WRITE` | `{ body, parentId? }`; triggers mention/reply notifications | `201`, `400`, `403`, `404` |
| `PATCH` | `/comments/:commentId` | Author + `CONTENT_WRITE` | `{ body }` — edits authored comment (`editedAt` stamped) | `200`, `400`, `403`, `404` |
| `DELETE` | `/comments/:commentId` | Author, `OWNER`, or `ADMIN` | Deletes comment | `200`, `403`, `404` |
| `POST` | `/comments/:commentId/resolve` | `CONTENT_WRITE` | Marks thread resolved (`resolvedAt`) | `200`, `403`, `404` |
| `POST` | `/comments/:commentId/reopen` | `CONTENT_WRITE` | Reopens resolved thread | `200`, `403`, `404` |

---

## Notifications, Activity & Workspace Search (`/api/v1/...`)

| Method | Path | Auth / Permission | Notes | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/notifications` | `JwtAuthGuard` | Query `?unreadOnly=true\|false&limit=20&cursor=UUID`; filtered by live `workspace_members` | `200` |
| `GET` | `/notifications/unread-count` | `JwtAuthGuard` | `{ unreadCount: number }` | `200` |
| `PATCH` | `/notifications/:notificationId/read` | `JwtAuthGuard` | Marks owned notification read and emits `notification:read` | `200`, `404` |
| `PATCH` | `/notifications/read-all` | `JwtAuthGuard` | Marks all user unread notifications read and emits `notification:read-all` | `200` |
| `GET` | `/workspaces/:workspaceId/activity` | `WORKSPACE_READ` | Query `?limit=25&cursor=UUID`; paginated workspace audit history | `200`, `403` |
| `GET` | `/workspaces/:workspaceId/search` | `WORKSPACE_READ` | Query `?q=...&type=all\|document\|board\|task&limit=...&offset=...&includeArchived=false`; PG FTS + `pg_trgm` ranked results with snippets | `200`, `400`, `403` |

---

## Phase 3 WebSocket Extensions (`/collaboration` Namespace)

- **Automatic User Room:** Authenticated sockets automatically join `user:<userId>` in `handleConnection`.
- **Client -> Server Events:** `board:join` (`{ boardId: UUID }`), `board:leave` (`{ boardId: UUID }`).
- **Server -> Client Events:**
  - `board:joined` (`{ boardId, workspaceId, role, isArchived }`)
  - `board:error` (`{ code, message, boardId? }`)
  - `board:event` (`{ eventId, workspaceId, boardId, type, actorId, payload }`)
  - `board:role-updated` (`{ boardId, workspaceId, role }`)
  - `board:access-revoked` (`{ boardId, reason }`)
  - `comment:event` (`{ workspaceId, entityType, entityId, commentId, action }`)
  - `notification:new` (notification payload), `notification:read` (`{ userId, notificationId, readAt }`), `notification:read-all` (`{ userId, readAt }`)
