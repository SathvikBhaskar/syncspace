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

## 2. Phase 2 Real-Time & Collaboration Security Controls

| Threat | Mitigation Implemented | Verification |
| :--- | :--- | :--- |
| Unauthenticated or cross-origin WebSocket handshake | `CollaborationGateway.afterInit` registers Socket.IO namespace `server.use(...)` middleware (`ISS-004`) to validate `Origin` (`CORS_ORIGIN`) and verify Bearer access JWT + DB user before `connect` completes | Verified in `documents-collaboration.integration.spec.ts` (`AUTH_REQUIRED` & disallowed origin rejected) |
| Unauthorized room join / cross-workspace document access | `CollaborationAuthService.authorizeDocumentJoin` queries PostgreSQL `workspace_members` & document `workspaceId` live; REST endpoints enforce `DocumentsService` workspace permission checks | Verified in `documents-collaboration.integration.spec.ts` |
| Read-only (`VIEWER`) modifying collaborative Yjs document | `CollaborationGateway.handleDocumentUpdate` queries live PostgreSQL role via `getLiveRole` and rejects non-`CONTENT_WRITE` updates with `FORBIDDEN`; frontend disables toolbar & Tiptap `editable` | Verified in `documents-collaboration.integration.spec.ts` & Playwright E2E Test 4 |
| Stale permissions after live downgrade or member removal | `WorkspacesService` emits in-process events via `CollaborationEventsService`; `CollaborationGateway` immediately updates socket role / revokes room access (`document:role-updated`, `document:access-revoked`) and cleans Redis presence; every `document:update` also revalidates PostgreSQL | Verified in `documents-collaboration.integration.spec.ts` & Playwright E2E Test 4 |
| Oversized, malformed, or flooding WebSocket payloads | `maxHttpBufferSize: 512 KB`, per-update cap `MAX_UPDATE_BYTES = 256 KB`, awareness cap `8 KB`, malformed Yjs decoder catch (`MALFORMED_UPDATE`), per-socket rate limits (`60 updates/sec`, `30 presence/sec`), and room persist queue cap (`200`) | Verified in `document-room.manager.spec.ts` & `documents-collaboration.integration.spec.ts` |
| Stored XSS via rich-text links | Safe link scheme sanitization (`sanitizeSafeUrl` in `frontend/src/lib/url.ts`) blocks `javascript:`/`data:` URLs while Tiptap renders schema-constrained ProseMirror nodes without unsafe `dangerouslySetInnerHTML` | Verified by code inspection & `npm run build` |

## 3. Dependency Vulnerability Audit (2026-12-08)

Executed after all Phase 2 dependency additions (`yjs`, `y-protocols`, `socket.io`, `socket.io-client`, `@tiptap/*`) without running `npm audit fix --force`:

- **Backend (`cd backend && npm audit`):** `25 vulnerabilities (19 moderate, 6 high, 0 critical)`:
  - `19 moderate` (`glob <=14.0.5`, `minimatch 7.0.0–11.0.7`): dev/test dependencies only (`@nestjs/cli` and `jest` test runner).
  - `3 high` (`ws 8.0.0–8.22.2`, `GHSA-37g9-w4hg-h9qr` via `socket.io-client` -> `engine.io-client`): `devDependencies` only (used in integration tests, never loaded in the NestJS server runtime).
  - `3 high` (`effect <=3.22.0`, `GHSA-7589-6fvf-x4pw` via `prisma` -> `@prisma/config`): present in `npm audit --omit=dev` because Prisma CLI metadata declares transitive dependencies; `prisma` CLI is invoked only for offline migrations/client generation, never inside NestJS HTTP/WebSocket request paths (`TD-002`).
- **Frontend (`cd frontend && npm audit` and `npm audit --omit=dev`):** `3 high severity vulnerabilities (0 moderate, 0 critical)`:
  - `ws 8.0.0–8.22.2` (`GHSA-37g9-w4hg-h9qr` Memory exhaustion DoS via unbounded automatic pong responses) pulled transitively by `socket.io-client -> engine.io-client -> ws`. In browser builds (`vite build`), `engine.io-client` uses native browser `WebSocket` rather than the Node.js `ws` package (`ws` is excluded from client browser bundles). Tracked in `TECHNICAL_DEBT.md` (`TD-006`).

## 4. Known Unresolved Risks (Deferred to Later Phases)

- Throttler storage (`@nestjs/throttler`) and `DocumentRoomManager` / `CollaborationEventsService` operate per Node instance (`TD-004`, `TD-005`), requiring Redis-backed throttler storage + Redis Streams Socket.IO adapter when scaling horizontally across multiple backend replicas.
- Server-side HTML sanitization on arbitrary export/comment rich text (when comments/attachments are introduced in Phase 3).
