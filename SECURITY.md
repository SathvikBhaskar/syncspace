# SyncSpace — Security Architecture & Controls

## 1. Threat Model & Implemented Controls (Phase 1)

| Threat | Mitigation Implemented | Verification |
| :--- | :--- | :--- |
| Plaintext credential compromise | `argon2` (`argon2id`) password hashing (`AuthService.hashPassword`) | Verified in unit & `auth-users.integration.spec.ts` (`$argon2id$`) |
| User/email enumeration on login | Dummy Argon2id verification on missing email + uniform `401 Invalid email or password` | Verified in `auth-users.integration.spec.ts` |
| Long-lived credential theft in browser storage | Access JWT (`15m`) kept strictly in JS memory (`frontend/src/lib/api.ts`); refresh token kept in `HttpOnly`, `SameSite=Lax` cookie scoped to `/api/v1/auth` | Verified by code inspection & Playwright E2E reload test |
| Stolen or replayed refresh token | Only `SHA-256(token)` persisted in `refresh_tokens`; atomic rotation via `prisma.$transaction`; reuse of revoked token revokes entire `familyId` | Verified in `auth.service.spec.ts` & `auth-users.integration.spec.ts` |
| CSRF on cookie-authenticated endpoints | `CsrfOriginGuard` enforces `X-Requested-With: SyncSpace` + allowed `Origin` on `/auth/refresh` and `/auth/logout` | Verified in `auth-users.integration.spec.ts` (`403` without header or disallowed origin) |
| Multi-tab refresh race triggering false reuse | Frontend coordinates refresh calls via `navigator.locks` (`syncspace_auth_refresh`) + `BroadcastChannel('syncspace-auth')` | Implemented in `frontend/src/lib/api.ts` |
| Brute-force auth attempts | `@nestjs/throttler` global guard + tighter route-level `@Throttle` on `/auth/register`, `/auth/login`, `/auth/refresh` | Configured in `AppModule` & `AuthController` |
| Cross-tenant workspace access & stale RBAC | `WorkspaceMemberGuard` validates UUID and queries PostgreSQL `workspace_members` live on every request; `WorkspacePermissionsGuard` enforces centralized matrix | Verified in `workspaces-rbac-invitations.integration.spec.ts` (including immediate downgrade check) |
| Vertical / horizontal privilege escalation | `canInviteRole`, `canChangeMemberRole`, `canRemoveMember` forbid assigning `OWNER` via role change, forbid `ADMIN` creating/modifying `ADMIN` or `OWNER`, and protect last owner | Verified in `permissions.spec.ts` & `workspaces-rbac-invitations.integration.spec.ts` |
| Invitation token leakage / replay / hijacking | 32-byte CSPRNG token stored only as `SHA-256(token)`; 7-day expiry; email-bound recipient check; atomic `PENDING -> ACCEPTED` update | Verified in `invitations.service.spec.ts` & `workspaces-rbac-invitations.integration.spec.ts` |
| Mass assignment & unvalidated input | Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` | Verified in `auth-users.integration.spec.ts` (`400` on `email` patch) |
| Secret leakage & security headers | `.env` gitignored; `helmet()` enabled; `AllExceptionsFilter` never leaks stack traces or DB internals to clients | Verified via `git status` & `AllExceptionsFilter` |

## 2. Dependency Vulnerability Audit (2026-12-08)

- **Frontend (`cd frontend && npm audit`):**
  - `0` vulnerabilities (`info: 0, low: 0, moderate: 0, high: 0, critical: 0`).
- **Backend (`cd backend && npm audit --omit=dev`):**
  - `0` critical vulnerabilities.
  - `3` high-severity advisories reported on `effect <= 3.22.0` (`GHSA-7589-6fvf-x4pw`, ReDoS in `Schema.TemplateLiteral`), pulled transitively by `prisma@7.10.1` (`@prisma/config`) via `@prisma/client`'s `peerOptional prisma`. Because `prisma` CLI / `@prisma/config` is only invoked for offline schema generation/migrations and is not executed on incoming HTTP requests, this carries negligible runtime exposure in Phase 1; tracked in `TECHNICAL_DEBT.md` (`TD-002`).
  - Full dev+prod audit count: `22` (`0` low, `19` moderate, `3` high, `0` critical).

## 3. Known Unresolved Risks (Deferred to Later Phases)

- WebSocket handshake authentication, room membership revalidation on permission change, and rich-text sanitization apply to Phase 2–3 when Socket.IO and Tiptap are introduced.
- Throttler storage currently uses NestJS default in-memory storage per backend instance (`TD-004`), which will be moved to Redis-backed throttler storage when multi-instance scaling is introduced.
