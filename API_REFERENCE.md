# SyncSpace — API Reference

> **Base URL (local):** `http://localhost:3001/api/v1`  
> **Swagger / OpenAPI UI:** `http://localhost:3001/api/docs` (JSON spec: `/api/docs-json`)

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

## Planned WebSocket Events (Phase 2–3)

Real-time Socket.IO gateway events (`doc:join`, `doc:leave`, `doc:sync-state`, `doc:update`, `doc:awareness`, `presence:update`) will be implemented in Phase 2.
