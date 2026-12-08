# SyncSpace — System Architecture

> **Status:** Phase 1 Verified (Foundation, Auth, Users, Workspaces, RBAC, Invitations). Phase 2–3 components marked as planned.

## 1. High-Level System Diagram

```mermaid
flowchart LR
    Client["React 19 + TypeScript + Vite Client (:5173)\n(In-memory JWT + HttpOnly Refresh Cookie\n+ Web Locks / BroadcastChannel)"]
    API["NestJS 11 REST API (:3001/api/v1)\n(Auth, Users, Workspaces, RBAC, Invitations)"]
    WS["NestJS Socket.IO Gateway (Phase 2)\n(Yjs Sync, Awareness Cursors, Presence)"]
    PG[("PostgreSQL 16 (:5432)\n(Prisma 7 + @prisma/adapter-pg)")]
    Redis[("Redis 7 (:6380)\n(Health, Future Presence & Pub/Sub)")]

    Client -->|"HTTP / REST + Bearer JWT + Cookie"| API
    Client -.->|"Phase 2: WSS / Socket.IO"| WS
    API --> PG
    API --> Redis
    WS -.-> PG
    WS -.-> Redis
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

## 5. Known Architectural Limitations (Phase 1)

- Single-node NestJS process with in-memory `@nestjs/throttler` storage (`TD-004`).
- Invitation delivery currently relies on copyable share links; SMTP/email delivery can be plugged into `InvitationsService.createInvitation` later without changing token storage or acceptance logic.
- Real-time Yjs document sync and Kanban boards are scoped for Phases 2–3.
