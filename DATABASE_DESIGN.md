# SyncSpace — Database Design

> **Engine:** PostgreSQL 16  
> **ORM:** Prisma  
> **Status:** Initial Schema Design (`P1-02`) — synchronized with `backend/prisma/schema.prisma`.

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
- **Columns:** `title`, `yjsState` (`Bytes` / `BYTEA` compacted CRDT snapshot), `plainText` (`TEXT`, extracted for search), `isArchived` (`Boolean`), `createdAt`, `updatedAt`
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
- `boards`: `id`, `workspaceId` (`CASCADE`), `name`, `description`, `createdAt`, `updatedAt`
- `board_columns`: `id`, `boardId` (`CASCADE`), `name`, `position` (`Int`), `createdAt`, `updatedAt`; index `(boardId, position)`
- `tasks`: `id`, `workspaceId` (`CASCADE`), `columnId` (`CASCADE`), `title`, `description`, `priority` (`LOW | MEDIUM | HIGH | URGENT`), `position` (`Int`), `dueDate`, `assigneeId` (`SET NULL`), `createdById` (`SET NULL`), `createdAt`, `updatedAt`
- **Indexes on `tasks`:** `(columnId, position)`, `(workspaceId, assigneeId)`, `(workspaceId, priority)`

### `comments`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `documentId -> documents.id` (`ON DELETE CASCADE`), `taskId -> tasks.id` (`ON DELETE CASCADE`), `authorId -> users.id` (`ON DELETE CASCADE`), `parentId -> comments.id` (`ON DELETE CASCADE`)
- **Columns:** `body` (`TEXT`), `resolvedAt`, `createdAt`, `updatedAt`
- **Indexes:** `(documentId, createdAt)`, `(taskId, createdAt)`, `(workspaceId)`

### `notifications`
- **PK:** `id` (`UUID`)
- **FK:** `userId -> users.id` (`ON DELETE CASCADE`), `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `actorId -> users.id` (`ON DELETE SET NULL`)
- **Columns:** `type` (`MENTION | INVITATION | TASK_ASSIGNED | COMMENT_REPLY`), `title`, `message`, `entityType`, `entityId`, `readAt`, `createdAt`
- **Indexes:** `(userId, readAt, createdAt)`

### `activity_logs`
- **PK:** `id` (`UUID`)
- **FK:** `workspaceId -> workspaces.id` (`ON DELETE CASCADE`), `actorId -> users.id` (`ON DELETE SET NULL`)
- **Columns:** `action`, `entityType`, `entityId`, `metadata` (`JSONB`), `createdAt`
- **Indexes:** `(workspaceId, createdAt)`

---

## 3. Multi-Tenant Isolation & Normalization

- Every tenant-owned entity (`Document`, `Board`, `Task`, `Comment`, `ActivityLog`, `Notification`) carries or resolves cleanly to `workspaceId`.
- `WorkspaceMember` enforces `(workspaceId, userId)` uniqueness so a user holds exactly one role per workspace.
- `plainText` on `documents` is a deliberate denormalization updated alongside Yjs compaction to enable indexed PostgreSQL search without decoding `BYTEA` CRDT blobs on every search query.

## 4. Transaction Boundaries

- **Register / Refresh Token Rotation:** Atomic update of revoked token + creation of replacement token inside `prisma.$transaction`; reuse of an already-revoked token revokes the entire `familyId`.
- **Workspace Creation:** Creates `Workspace`, `WorkspaceMember (OWNER)`, and starter `Board` + default columns atomically.
- **Invitation Acceptance:** Verifies token/expiry/email match, sets invitation `ACCEPTED`, and creates `WorkspaceMember` atomically.
- **Kanban Card Reorder:** Shifts sibling task `position` values and updates moved task `columnId` + `position` inside a transaction.
- **Yjs Update Compaction:** Reads pending `document_updates`, merges with `documents.yjsState`, updates `documents.yjsState`, and deletes compacted rows up to `maxId` atomically.

## 5. Migration & Backup Strategy

- All schema evolution uses versioned Prisma SQL migrations (`npx prisma migrate dev` in dev, `npx prisma migrate deploy` in CI/Docker).
- Local backups can be taken via `pg_dump` inside the PostgreSQL Docker container (`pg_dump -U syncspace syncspace_dev > backup.sql`, never committed to Git).
