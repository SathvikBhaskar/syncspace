# SyncSpace — System Architecture

> **Status:** Initial baseline architecture (Phase 1). Sections will be expanded and updated alongside actual implementation.

## 1. High-Level System Diagram

```mermaid
flowchart LR
    Client["React + Vite Client\n(Tiptap + Yjs + Socket.IO Client)"]
    API["NestJS REST API\n(Auth, Workspaces, Docs, Kanban, Comments)"]
    WS["NestJS Socket.IO Gateway\n(Yjs Sync, Awareness Cursors, Presence, Notifications)"]
    PG[("PostgreSQL 16\n(Prisma ORM)")]
    Redis[("Redis\n(Presence, Pub/Sub, Rate Limit / Cache)")]

    Client -->|"HTTPS / REST + JWT"| API
    Client <-->|"WSS / Socket.IO + JWT"| WS
    API --> PG
    API --> Redis
    WS --> PG
    WS --> Redis
```

## 2. Component Responsibilities

- **Frontend (`frontend/`):** React + TypeScript + Vite SPA styled with Tailwind CSS and shadcn/ui-compatible components. Hosts Tiptap rich-text editor bound to a local `Y.Doc`, Socket.IO real-time transport, Kanban drag/move UI, and workspace/role management views.
- **Backend REST API (`backend/`):** Modular NestJS application with strict DTO validation, Swagger/OpenAPI generation, Argon2/bcrypt password hashing, JWT access + rotating refresh token auth, RBAC guards, and Prisma data access.
- **WebSocket Gateway (`backend/`):** Socket.IO gateway authenticating handshakes via JWT, authorizing document-room joins against PostgreSQL workspace memberships, relaying binary Yjs CRDT updates and Awareness states, and publishing presence/notifications.
- **PostgreSQL:** Primary system of record for users, sessions, workspaces, memberships, invitations, documents, binary Yjs state/updates, version snapshots, boards/columns/tasks, comments, notifications, and activity logs.
- **Redis:** Ephemeral high-throughput store for online user presence (`room -> active users` with TTL), Socket.IO cross-instance pub/sub adapter readiness, and rate-limiting counters.

## 3. Authentication & Token Rotation Flow

```mermaid
sequenceDiagram
    participant U as Client
    participant A as AuthController / AuthService
    participant DB as PostgreSQL (RefreshToken)

    U->>A: POST /api/v1/auth/login (email, password)
    A->>DB: Verify password hash; insert hashed refresh token (familyId)
    A-->>U: Access JWT (15m) + Refresh Token (httpOnly cookie / rotated payload)
    U->>A: POST /api/v1/auth/refresh
    A->>DB: Lookup token hash; check revoked/reuse
    alt Token valid & unrevoked
        A->>DB: Mark old token revoked; issue new rotated token in same family
        A-->>U: New Access JWT + New Refresh Token
    else Reuse detected (already revoked)
        A->>DB: Revoke entire token family
        A-->>U: 401 Unauthorized (session terminated)
    end
```

## 4. WebSocket Connection & Collaborative Editing Lifecycle

1. Client connects to Socket.IO with access JWT in `auth.token`.
2. Gateway verifies JWT signature and expiration; disconnects unauthenticated sockets immediately.
3. Client requests `doc:join` for `documentId`.
4. Backend verifies user is a member of the document's workspace (checking current role in PostgreSQL).
5. Backend loads persisted Yjs document state (`Y.encodeStateAsUpdate`) and sends initial sync state (`doc:sync-state`) plus current room presence.
6. Client applies server state to local `Y.Doc` and broadcasts incremental binary updates (`doc:update`) on local edits.
7. Gateway verifies user role is `OWNER`, `ADMIN`, or `EDITOR` (rejects `VIEWER` updates), persists/compacts binary update durably, and broadcasts to other room members.
8. Awareness messages (`doc:awareness`) propagate live cursor positions and selection ranges without polluting persisted document history.

## 5. Security Boundaries

- **Client Boundary:** Never trusted for authorization, role checks, or tenant scoping.
- **Workspace Isolation Boundary:** Every workspace-scoped endpoint and WebSocket event resolves `workspaceId` from the database record and checks `WorkspaceMember` membership for `req.user.id`.
- **Persistence Boundary:** All state-changing multi-table operations (workspace creation + owner membership, invitation acceptance, refresh token rotation, task reordering) execute inside `prisma.$transaction`.

## 6. Known Architectural Limitations (Initial Design)

- Single-node NestJS process in local development; Redis adapter enables horizontal scaling when multiple backend replicas are introduced.
- Binary Yjs update logs require periodic compaction into full snapshots to prevent unbounded update row growth.
