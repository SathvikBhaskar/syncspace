# SyncSpace — Security Architecture & Controls

## 1. Threat Model & Implemented Controls (Phase 1)

| Threat | Mitigation Implemented | Verification |
| :--- | :--- | :--- |
| Plaintext credential compromise | `argon2` (`argon2id`) password hashing (`AuthService.hashPassword`) | Verified in unit & `auth-users.integration.spec.ts` (`$argon2id$`) |
| User/email enumeration on login | Dummy Argon2id verification on missing email + uniform `401 Invalid email or password` | Verified in `auth-users.integration.spec.ts` |
| Long-lived credential persistence risk in browser storage | Access JWT (`15m`) is kept strictly in JS memory (`frontend/src/lib/api.ts`) rather than `localStorage` (reducing persistent credential exposure, though active in-page XSS can still call authenticated endpoints during a session); refresh token is stored in an `HttpOnly`, `SameSite=Lax` cookie scoped to `/api/v1/auth` | Verified by code inspection & Playwright E2E reload test |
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

## 3. Phase 3 Productivity, Kanban, Comments, Notifications & Search Security Controls

| Threat | Mitigation Implemented | Verification |
| :--- | :--- | :--- |
| Unauthorized Kanban board/column/task mutation or cross-tenant IDOR | Workspace-prefixed routes guard via `WorkspaceMemberGuard` + `WorkspacePermissionsGuard`; item routes (`/boards/:id`, `/tasks/:id`, `/tasks/:id/move`) query live `WorkspaceMember` permissions inside `BoardsService` transactions; `VIEWER` blocked from writes | Verified in `boards.service.spec.ts`, `phase3-productivity.integration.spec.ts`, and Playwright E2E |
| Unauthorized `board:<id>` WebSocket room subscription or stale member listening | `CollaborationGateway.handleBoardJoin` validates `UUID` and checks live `WorkspaceMember` via `CollaborationAuthService.authorizeBoardJoin`; workspace removals emit `board:access-revoked` and leave `board:<id>` | Verified in `phase3-productivity.integration.spec.ts` |
| Lost-update overwrites or cross-column move deadlocks | Deterministic sorted `board_columns FOR UPDATE` locks prevented AB/BA cross-column deadlocks across tested concurrent opposite-direction move workloads; optional `expectedVersion` returns HTTP `409 Conflict` with `latestTask` instead of overwriting | Verified in `boards.service.spec.ts` & all 6 concurrent move specs in `phase3-productivity.integration.spec.ts` |
| Cross-workspace `@mention` spoofing / assignee injection / XSS in comments | `CommentsService` parses `@[Name](uuid)`, strips control characters, validates referenced users against `workspace_members`, excludes self-mentions, and ignores out-of-workspace targets; `BoardsService` validates assignee membership; UI renders mention pills safely without HTML injection | Verified in `comments.service.spec.ts` & `phase3-productivity.integration.spec.ts` |
| Removed member retaining visibility into restricted workspace notifications | `NotificationsService` read/unread queries filter by `workspace.members.some({ userId })` so removed users stop seeing notifications belonging to revoked workspaces | Verified in `notifications.service.spec.ts` & `phase3-productivity.integration.spec.ts` |
| SQL injection or tenant leakage in PostgreSQL FTS/trigram search | `SearchService` validates workspace membership (`WORKSPACE_READ`), uses parameterized `$queryRaw` queries exclusively, scopes strictly by `workspace_id`, and hides archived items by default | Verified in `search.service.spec.ts` & `phase3-productivity.integration.spec.ts` |

## 4. Phase 4 Security & Hardening Audit (`P4-11` & `P4-13`, Updated 2026-12-09)

| Control / Audit Check | Implementation / Result | Verification |
| :--- | :--- | :--- |
| Batch commit authorization linearization | `CollaborationAuthService.getBatchCommitAuthState` validates live `WorkspaceMember` `CONTENT_WRITE` + `Document.isArchived` in a single SQL `JOIN` per group commit (`BatchAuthorizationError` revokes unauthorized members inside the commit boundary) | Verified in `phase4-collaboration-races.integration.spec.ts` |
| Immediate WS revocation on session invalidation or archive | `AuthService.logoutAll`, `UsersService.changePassword`, and `DocumentsService` archive/restore emit `user.sessions_revoked` & `document.archive_changed` via `CollaborationEventsService`, forcing immediate Socket.IO disconnect/read-only enforcement | Verified in `phase4-collaboration-races.integration.spec.ts` |
| Secrets & credential scan across repository | `git ls-files` confirms only `.env.example` & `backend/.env.example` exist (zero `.env`, `.pem`, `.key`, `id_rsa`); targeted regex scan across `backend/src` and `frontend/src` confirms `0` hardcoded secrets | Executed `git ls-files` + pattern scan on `2026-12-09` |
| Production container isolation, Swagger exposure & cookie flag | `postgres` and `redis` reside strictly on `internal: true` network in `docker-compose.prod.yml`; `backend` (`USER node`) omits Prisma dev CLI (`migrator` stage isolated) and disables Swagger `/api/docs` by default when `NODE_ENV=production` (`SWAGGER_ENABLED=false`); `frontend` uses `nginx-unprivileged` with `X-Content-Type-Options: nosniff` & `X-Frame-Options: DENY`; `docker-compose.prod.yml` defaults `COOKIE_SECURE=true`, while `docker-compose.prod.local.yml` explicitly overrides `COOKIE_SECURE=false` for local HTTP verification | Verified via `docker compose -f docker-compose.prod.yml config --quiet`, `docker-compose.prod.local.yml`, & `smoke-docker.mjs --local-nginx` (`404` on `/api/docs`) |

### Dependency Vulnerability Audit (`P4-11`, Executed 2026-12-09 — No `--force`, No Unrequested Major Downgrades)

- **Backend (`cd backend && npm audit`):** `25 vulnerabilities (19 moderate, 6 high, 0 critical)`:
  - `19 moderate` (`glob`, `minimatch`): dev/test tooling only (`@nestjs/cli` and `jest`).
  - `3 high` (`ws` via `socket.io-client -> engine.io-client`): `devDependencies` only (used strictly in Jest/benchmark scripts, never in NestJS runtime).
  - **Backend Production Only (`npm audit --omit=dev`):** `3 high (0 critical, 0 moderate)` (`prisma -> @prisma/config -> effect` ReDoS in `Schema.TemplateLiteral`, `GHSA-7589-6fvf-x4pw`). Prisma CLI is never executed by NestJS request handlers and is excluded from the `runner` Docker stage (`TD-002`; `npm audit fix --force` would destructively downgrade Prisma `7.10.1 -> 6.12.0`).
- **Frontend (`cd frontend && npm audit` and `npm audit --omit=dev`):** `3 high (0 moderate, 0 critical)` (`socket.io-client -> engine.io-client -> ws`, `GHSA-37g9-w4hg-h9qr` memory exhaustion via unbounded auto pong). Browser bundles use native `window.WebSocket` (`ws` is Node-only, excluded from Vite runtime bundle); `npm audit fix --force` proposes a breaking downgrade to `socket.io-client@4.2.0` (`TD-006`).

## 5. Post-`v1.0.0` External Audit Security Hardening (2026-12-09)

| Hardening Control | Implementation | Verification |
| :--- | :--- | :--- |
| Immediate access JWT revocation (`ISS-013`, `0b0b113`) | Added `User.tokenVersion` (`20261209153000_add_user_token_version`) and signed numeric `tv` claim in access JWTs; `AuthService.logoutAll` and `UsersService.changePassword` increment `tokenVersion` atomically alongside refresh revocation; `JwtStrategy.validate` and `CollaborationAuthService.authenticateSocket` reject mismatched or missing `tv` | Verified in `jwt.strategy.spec.ts`, `auth-users.integration.spec.ts`, and `phase4-collaboration-races.integration.spec.ts` (HTTP `401` + WS `AUTH_REQUIRED` on reconnect) |
| Production secret enforcement & placeholder rejection (`e2b0c7b`) | `docker-compose.prod.yml` requires `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` (`:?... is required`, zero default fallbacks); `validateEnv` in `NODE_ENV=production` rejects identical access/refresh secrets and known placeholder/test/dev secret strings | Verified via `docker compose --env-file NUL -f docker-compose.prod.yml config --quiet` (fails non-zero), `env.validation.spec.ts`, & CI `docker-build` |
| Localhost port isolation (`e2b0c7b`) | `docker-compose.yml` binds dev Postgres (`5432`) and Redis (`6380`) strictly to `127.0.0.1`; `docker-compose.prod.local.yml` overrides `frontend` edge port to `127.0.0.1:8080:8080` (`COOKIE_SECURE=false` strictly for local loopback smoke testing) | Verified via `docker compose config` (`host_ip: 127.0.0.1`) & CI check |
| Bounded reverse-proxy trust (`e2b0c7b`) | `TRUST_PROXY` env var (validated against integer hop counts / `'loopback'` / `'false'`; blind `true` rejected) configures Express `trust proxy` in `main.ts` (`1` hop behind Nginx in `docker-compose.prod.yml`, `0` by default in `.env.example`) so rate limiting respects trusted proxy headers without spoofing | Verified in `env.validation.spec.ts` & `main.ts` |
| Demo seed production safeguards (`e2b0c7b`) | `scripts/seed-demo.mjs` (`assertSafeDemoTarget`) blocks `NODE_ENV=production`, blocks `prod`-named DBs, restricts default execution strictly to loopback `syncspace_dev`/`syncspace_test`, and requires both `--allow-nonlocal-demo` + `CONFIRM_DEMO_SEED=yes` otherwise | Verified negative rejections (`NODE_ENV=production` & remote DB non-zero exit) & CI production login check (`401` on `owner@syncspace.demo`) |
| Automated dependency monitoring (`e2b0c7b`) | Added `.github/dependabot.yml` (weekly `npm`, `docker`, and `github-actions` PR checks) | Committed & active on GitHub |

## 6. Known Unresolved Risks

- Throttler storage (`@nestjs/throttler`) and `DocumentRoomManager` / `CollaborationEventsService` operate per Node instance (`TD-004`, `TD-005`), limiting backend deployment to `replicas: 1` (`ARCHITECTURE.md §7.3`) until distributed Redis routing/leases are built.
- Upstream advisories `TD-002` (`effect` via Prisma CLI) and `TD-006` (`ws` via `socket.io-client` optional Node transport) remain open pending upstream non-breaking patches (`npm audit --omit=dev --audit-level=critical` passes cleanly without `--force` downgrades).
- Comments are intentionally plain text + validated `@[Name](uuid)` tokens (`ADR-014`); if rich-text comments are introduced later, server-side HTML sanitization will be required.
