# SyncSpace — API Reference

> Base URL (local): `http://localhost:3000/api/v1`  
> OpenAPI / Swagger UI (once backend is running): `http://localhost:3000/api/docs`

This document will be kept synchronized with implemented NestJS controllers, DTO validation rules, and Socket.IO gateways.

---

## Planned REST Endpoints (Phase 1–3)

### Health
- `GET /api/v1/health` — Public health check returning database and Redis readiness status.

### Authentication (`/api/v1/auth`)
- `POST /api/v1/auth/register` — Register a new user account.
- `POST /api/v1/auth/login` — Authenticate and receive access + refresh tokens.
- `POST /api/v1/auth/refresh` — Rotate refresh token and issue a new access token.
- `POST /api/v1/auth/logout` — Revoke active refresh token session.
- `GET /api/v1/auth/me` — Retrieve authenticated user profile (`Bearer JWT`).

### Workspaces & Members (`/api/v1/workspaces`)
- `POST /api/v1/workspaces` — Create workspace (creator becomes `OWNER`).
- `GET /api/v1/workspaces` — List workspaces where current user is a member.
- `GET /api/v1/workspaces/:workspaceId` — Get workspace details (member only).
- `PATCH /api/v1/workspaces/:workspaceId` — Update workspace (`OWNER`, `ADMIN`).
- `DELETE /api/v1/workspaces/:workspaceId` — Delete workspace (`OWNER`).
- `GET /api/v1/workspaces/:workspaceId/members` — List members and roles.
- `PATCH /api/v1/workspaces/:workspaceId/members/:memberId` — Change member role (`OWNER`, `ADMIN`).
- `DELETE /api/v1/workspaces/:workspaceId/members/:memberId` — Remove member.
- `POST /api/v1/workspaces/:workspaceId/invitations` — Invite member by email & role (`OWNER`, `ADMIN`).
- `POST /api/v1/invitations/:token/accept` — Accept workspace invitation.

---

## Planned WebSocket Events (Socket.IO, Phase 2–3)

| Event | Direction | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `doc:join` | Client -> Server | JWT + Workspace Member | Join document room and request initial Yjs state |
| `doc:leave` | Client -> Server | JWT | Leave document room and clear presence |
| `doc:sync-state` | Server -> Client | JWT + Member | Full encoded `Y.Doc` state vector / update on join |
| `doc:update` | Bidirectional | JWT + `EDITOR`+ | Incremental binary Yjs CRDT update |
| `doc:awareness` | Bidirectional | JWT + Member | Ephemeral cursor & selection awareness payload |
| `presence:update` | Server -> Client | JWT + Member | Active collaborators list in workspace/document |

_Detailed request/response JSON schemas, validation rules, and HTTP status codes will be added as each controller is implemented._
