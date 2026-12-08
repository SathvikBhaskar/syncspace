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

---

_Concepts for CRDTs (Yjs), WebSockets, Concurrency, Eventual Consistency, and CI/CD Deep-Dive will be expanded further in Phases 2–4._
