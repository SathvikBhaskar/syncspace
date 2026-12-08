# SyncSpace — Database Design

> **Engine:** PostgreSQL 16  
> **ORM:** Prisma  
> **Status:** Synchronized with `backend/prisma/schema.prisma` (Migrations `20261208164018_init` and `20261208170449_add_document_generation_and_archived_at`).

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ RefreshToken : has
    User ||--o{ WorkspaceMember : belongs_to
    User ||--o{ WorkspaceInvitation : sends
    User ||--o{ Document : creates
    User ||--o{ DocumentVersion : saves
    User ||--o{ Task : assigned_or_created
    User ||--o{ Comment : authors
    User ||--o{ Notification : receives
    User ||--o{ ActivityLog : triggers

    Workspace ||--o{ WorkspaceMember : has
    Workspace ||--o{ WorkspaceInvitation : issues
    Workspace ||--o{ Document : contains
    Workspace ||--o{ Board : contains
    Workspace ||--o{ ActivityLog : records

    Document ||--o{ DocumentUpdate : logs_yjs_updates
    Document ||--o{ DocumentVersion : snapshots
    Document ||--o{ Comment : receives

    Board ||--o{ BoardColumn : has
    BoardColumn ||--o{ Task : contains
    Task ||--o{ Comment : receives
```

---

## 2. Tables, Keys, Constraints & Indexes

### `users`
- **PK:** `id` (`UUID`, default `uuid_generate_v4()` / Prisma `uuid()`)
- **Unique:** `email` (lowercased normalized email)
- **Columns:** `email`, `passwordHash`, `name`, `avatarColor`, `avatarUrl` (nullable), `createdAt`, `updatedAt`

### `refresh_tokens`
- **PK:** `id` (`UUID`)
- **FK:** `userId -> users.id` (`ON DELETE CASCADE`)
- **Unique:** `tokenHash` (SHA-256 hex digest of raw opaque refresh token)
- **Columns:** `familyId` (`UUID`), `expiresAt`, `revokedAt`, `replacedById`, `userAgent`, `ipAddress`, `createdAt`
- **Indexes:** `(userId)`, `(familyId)`

### `workspaces`
- **PK:** `id` (`UUID`)
- **Unique:** `slug`
- **FK:** `ownerId -> users.id` (`ON DELETE RESTRICT` — ownership must be transferred or workspace deleted explicitly)
- **Columns:** `name`, `slug`, `description`, `createdAt`, `updatedAt`

### `workspace_members`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `userId -> users.id` (`ON DELETE CASCADE`)
- **Unique:** `(workspaceId, userId)`
- **Columns:** `role` (`WorkspaceRole`: `OWNER | ADMIN | EDITOR | VIEWER`), `joinedAt`, `updatedAt`
- **Indexes:** `(userId)`, `(workspaceId, role)`

### `workspace_invitations`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `invitedById -> users.id` (`ON DELETE CASCADE`)
- **Unique:** `tokenHash`, and partial/scoped uniqueness handling on pending invites
- **Columns:** `email`, `role` (`WorkspaceRole`), `status` (`InvitationStatus`: `PENDING | ACCEPTED | REVOKED | EXPIRED`), `expiresAt`, `acceptedAt`, `createdAt`
- **Indexes:** `(workspaceId, status)`, `(email, status)`

### `documents`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `createdById -> users.id` (`ON DELETE SET NULL`), `updatedById -> users.id` (`ON DELETE SET NULL`), `parentId -> documents.id` (`ON DELETE SET NULL`)
- **Columns:** `title`, `yjsState` (`Bytes` / `BYTEA` compacted CRDT snapshot), `plainText` (`TEXT`, extracted via `Y.XmlText.toDelta()`), `generation` (`Int`, default `1`, monotonically incremented on version restoration to isolate CRDT epochs), `isArchived` (`Boolean`), `archivedAt` (`DateTime?`), `createdAt`, `updatedAt`
- **Indexes:** `(workspaceId, isArchived, updatedAt)`, `(parentId)`

### `document_updates`
- **PK:** `id` (`BigInt` / autoincrement sequence for deterministic ordering)
- **FK:** `documentId -> documents.id` (`ON DELETE CASCADE`), `authorId -> users.id` (`ON DELETE SET NULL`)
- **Columns:** `updateBlob` (`Bytes` / `BYTEA`), `createdAt`
- **Indexes:** `(documentId, id)` — allows fast ordered replay & periodic compaction into `documents.yjsState`.

### `document_versions`
- **PK:** `id` (`UUID`)
- **FK:** `documentId -> documents.id` (`ON DELETE CASCADE`), `createdById -> users.id` (`ON DELETE SET NULL`)
- **Columns:** `versionNumber` (`Int`), `label`, `yjsSnapshot` (`Bytes`), `plainText`, `createdAt`
- **Unique:** `(documentId, versionNumber)`

### `boards`, `board_columns`, `tasks`
- `boards`: `id`, `workspaceId` (`CASCADE`), `createdById` (`SET NULL`), `name`, `description`, `isArchived` (`Boolean`, default `false`), `archivedAt` (`DateTime?`), `createdAt`, `updatedAt`; index `(workspaceId, isArchived, updatedAt)` + GIN FTS (`boards_fts_gin_idx`) + GIN `gin_trgm_ops` (`boards_name_trgm_idx`).
- `board_columns`: `id`, `boardId` (`CASCADE`), `name`, `position` (`Int`), `isArchived` (`Boolean`, default `false`), `archivedAt` (`DateTime?`), `createdAt`, `updatedAt`; index `(boardId, position)`.
- `tasks`: `id`, `workspaceId` (`CASCADE`), `boardId` (`CASCADE`), `columnId` (`CASCADE`), `title`, `description`, `priority` (`NONE | LOW | MEDIUM | HIGH | URGENT`), `position` (`Int`), `version` (`Int`, default `1`, incremented for optimistic concurrency), `labels` (`String[]`), `dueDate`, `completedAt` (`DateTime?`), `assigneeId` (`SET NULL`), `createdById` (`SET NULL`), `isArchived` (`Boolean`, default `false`), `archivedAt` (`DateTime?`), `createdAt`, `updatedAt`.
- **Indexes on `tasks`:** `(boardId, columnId, position)`, `(columnId, position)`, `(workspaceId, assigneeId)`, `(workspaceId, priority)`, `(workspaceId, isArchived, updatedAt)` + GIN FTS (`tasks_fts_gin_idx`) + GIN `gin_trgm_ops` (`tasks_title_trgm_idx`).
- **Additional Search Indexes on `documents`:** `documents_fts_gin_idx` (`to_tsvector('english', coalesce("title", '') || ' ' || coalesce("plain_text", ''))`) and `documents_title_trgm_idx` (`gin_trgm_ops` via `pg_trgm` extension).

### `comments`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `documentId -> documents.id` (`ON DELETE CASCADE`), `taskId -> tasks.id` (`ON DELETE CASCADE`), `authorId -> users.id` (`ON DELETE CASCADE`), `parentId -> comments.id` (`ON DELETE CASCADE`)
- **Columns:** `body` (`TEXT`), `mentionedUserIds` (`String[]`), `editedAt` (`DateTime?`), `resolvedAt`, `createdAt`, `updatedAt`
- **Indexes:** `(documentId, createdAt)`, `(taskId, createdAt)`, `(workspaceId)`

### `notifications`
- **PK:** `id` (`UUID`)
- **FK:** `userId -> users.id` (`ON DELETE CASCADE`), `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `actorId -> users.id` (`ON DELETE SET NULL`)
- **Columns:** `type` (`MENTION | INVITATION | TASK_ASSIGNED | TASK_UPDATED | COMMENT_REPLY | ROLE_CHANGED`), `title`, `message`, `entityType`, `entityId`, `metadata` (`JSONB`), `dedupeKey` (`TEXT`), `readAt`, `createdAt`
- **Unique & Indexes:** unique `dedupeKey` (`notifications_dedupe_key_key`), index `(userId, readAt, createdAt)`

### `activity_logs`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `actorId -> users.id` (`ON DELETE SET NULL`)
- **Columns:** `action`, `entityType`, `entityId`, `metadata` (`JSONB`), `createdAt`
- **Indexes:** `(workspaceId, createdAt)`

---

## 3. Multi-Tenant Isolation & Normalization

- Every tenant-owned entity (`Document`, `Board`, `Task`, `Comment`, `ActivityLog`, `Notification`) carries or resolves cleanly to `workspaceId`.
- `WorkspaceMember` enforces `(workspaceId, userId)` uniqueness so a user holds exactly one role per workspace.
- `plainText` on `documents` is maintained synchronously alongside Yjs persistence/compaction to enable indexed PostgreSQL search (`documents_fts_gin_idx`) without decoding `BYTEA` CRDT blobs on query.
- `Task.boardId` is persisted directly alongside `columnId` to support indexed `(boardId, columnId, position)` board reads, cascade deletion, and board-level filtering without repeated extra joins.

## 4. Transaction Boundaries

- **Register / Refresh Token Rotation:** Atomic update of revoked token + creation of replacement token inside `prisma.$transaction`; reuse of an already-revoked token revokes the entire `familyId`.
- **Workspace Creation:** Creates `Workspace` and `WorkspaceMember (OWNER)` (plus starter board creation on board provisioning) atomically.
- **Invitation Acceptance:** Verifies token/expiry/email match, sets invitation `ACCEPTED`, and creates `WorkspaceMember` atomically.
- **Kanban Task Move (`BoardsService.moveTask`):** Acquires sorted `board_columns` `FOR UPDATE` row locks inside `prisma.$transaction`, verifies live `WorkspaceMember` `CONTENT_WRITE` permission, checks optional `expectedVersion`, inserts with midpoint positioning (`POSITION_STEP = 1024`), compacts/rebalances adjacent gaps `<= 1`, records `activity_logs`, and commits notification rows atomically.
- **Notifications & Mentions (`NotificationsService.createInTransaction`):** Inserts inside the outer mutation transaction via `createMany({ skipDuplicates: true })` (`ON CONFLICT DO NOTHING` on `dedupeKey`) so duplicate dedupe hits never abort the parent transaction.
- **Yjs Update Compaction:** Triggered at `50` uncompacted rows (`COMPACTION_UPDATE_THRESHOLD`); reads pending `document_updates` up to `maxId`, merges into `documents.yjsState` + `plainText`, and deletes only `id <= maxId` inside `prisma.$transaction`.
- **Document Version Snapshot & Restoration:** Restoring a version creates an automatic pre-restore backup snapshot in `document_versions`, replaces `documents.yjsState` + `plainText`, clears stale `document_updates`, and atomically increments `documents.generation` inside `prisma.$transaction`.

## 5. Migration & Backup Strategy

- All schema evolution uses versioned Prisma SQL migrations (`20261208164018_init`, `20261208170449_add_document_generation_and_archived_at`, `20261208180000_add_phase3_productivity_features`) via `npx prisma migrate dev` in dev and `npx prisma migrate deploy` in test/CI/Docker.
- Local backups can be taken via `pg_dump` inside the PostgreSQL Docker container (`pg_dump -U syncspace syncspace_dev > backup.sql`, never committed to Git).
