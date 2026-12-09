# SyncSpace — Changelog

All notable changes to this project will be documented in this file using [Semantic Versioning](https://semver.org/).

## [1.0.1] — Unreleased (Pending Tag Authorization)

### Security
- **Immediate Access JWT Revocation (`ISS-013`, `0b0b113`):** Added `User.tokenVersion` (`20261209153000_add_user_token_version`) and signed numeric `tv` claims into access tokens; `AuthService.logoutAll` and `UsersService.changePassword` increment `tokenVersion` atomically alongside refresh-token revocation, and both HTTP `JwtStrategy` and WebSocket `CollaborationAuthService` reject stale `tv` tokens immediately.
- **Required Production Credentials & Proxy Trust (`e2b0c7b`):** Removed predictable password and JWT secret fallbacks from `docker-compose.prod.yml` (`:?... is required`), added production placeholder/identical-secret rejection and bounded `TRUST_PROXY` validation in `env.validation.ts` + `main.ts`, and updated `smoke-docker.mjs` / `ci.yml` to generate ephemeral secrets.
- **Localhost Port Binding & Demo Seed Guard (`e2b0c7b`):** Bound dev PostgreSQL (`5432`) and Redis (`6380`) in `docker-compose.yml` and local smoke edge (`8080`) in `docker-compose.prod.local.yml` strictly to `127.0.0.1`; updated `scripts/seed-demo.mjs` to reject `NODE_ENV=production`, `prod`-named DBs, and non-loopback targets unless explicitly overridden.
- **Dependabot:** Added `.github/dependabot.yml` for weekly `npm`, `docker`, and `github-actions` security updates.

### Changed
- **Repository Presentation & Docs Hygiene (`fc1b9d4`, `7e07493`):** Replaced starter `backend/README.md` and `frontend/README.md` with SyncSpace module docs, streamlined root `README.md` (with CI/MIT/TypeScript/v1.0.0 badges and prominent demo video link), moved engineering reference docs into `docs/engineering/`, and kept internal study/phase notes out of the public GitHub tree while preserving local copies.

## [1.0.0] — 2026-12-09

- Tagged `v1.0.0` at `da4b497` after MIT `LICENSE` publication, release-closure hardening (`COOKIE_SECURE=true`, `SWAGGER_ENABLED=false` by default in production), passing all 4 GitHub Actions CI jobs (`48268315656`), and full Docker Compose stack + restart-recovery verification on `ubuntu-latest`.

## [1.0.0-rc1] — 2026-12-09 (Phase 5 Final Release Candidate)

### Added
- Original geometric SVG wordmark (`frontend/src/components/ui/SyncSpaceLogo.tsx`) & updated `frontend/public/favicon.svg` + OpenGraph/SEO metadata in `frontend/index.html`.
- Lightweight lazy-loaded public landing page (`frontend/src/pages/LandingPage.tsx` at `/`, `102.49 KiB` gzip initial transfer with zero Tiptap/Yjs/dnd-kit/socket.io imports), responsive & landing Playwright E2E spec (`frontend/e2e/phase5-landing-responsive.spec.ts`), and `/` payload instrumentation in `scripts/profile-frontend.mjs`.
- Idempotent demonstration workspace seed script (`scripts/seed-demo.mjs` creating `Product Engineering Team`, 5 formatted Yjs docs, version snapshots, Kanban board, `@mention` comments, and 4 demo role accounts).
- Authentic browser screenshots (`docs/assets/*.png`), architecture SVG (`docs/assets/architecture.svg`), automated screenshot/overflow audit script (`scripts/capture-screenshots.mjs`), and reproducible `23.6 s` walkthrough recording (`docs/assets/demo-walkthrough.webm` via `scripts/record-demo.mjs`).
- Release & portfolio documentation suite: `FINAL_CODE_REVIEW.md`, `UI_REVIEW.md`, `RESUME_CONTENT.md`, `PORTFOLIO_CONTENT.md`, `CODEBASE_TOUR.md`, `LEARNING_PLAN.md`, `INTERVIEW_PREPARATION.md` (3-level Q&A), `PHASE_5_ACCEPTANCE_REPORT.md`, and `FINAL_REPORT.md`, plus recruiter-focused `README.md` and `P5-10` zero-cost deployment analysis in `DEPLOYMENT.md`.

### Fixed
- Fixed `AppShell` top header horizontal overflow across `360px` mobile, `390px` mobile, and `768px` tablet viewports (`125px`/`95px`/`76px -> 0px` across all `60` route/width checks) and preserved clean `Recent Documents` date visibility on narrow viewports (`WorkspaceOverviewPage.tsx`).
- Added `Escape`-to-close keyboard dismissal in `TaskDetailDrawer.tsx`.

## [0.4.0-phase4] — 2026-12-09

### Added
- Collaboration profiling harness (`backend/src/collaboration/collaboration-profiler.ts`, `scripts/profile-collab.mjs`) and bounded micro-batching benchmark (`scripts/benchmark-phase4-collab.mjs`).
- Prisma migration `20261209000000_phase4_search_optimization` adding stored generated weighted `search_vector` (`tsvector`) columns and GIN indexes across `documents`, `boards`, and `tasks`, plus `scripts/profile-search.mjs` and `scripts/benchmark-phase4-search.mjs`.
- Route-based frontend code splitting (`React.lazy` routes, `ChunkErrorBoundary`, lazy `CommandSearchModal`, Vite 8 `codeSplitting.groups`), `frontend/src/hooks/useFocusTrap.ts`, `aria-live="polite"` sync banner, `:focus-visible` & `prefers-reduced-motion` support, and `scripts/profile-frontend.mjs`.
- Collaboration concurrency race suite (`backend/test/phase4-collaboration-races.integration.spec.ts`), search correctness & freshness suite (`backend/test/phase4-search-correctness.integration.spec.ts`), fault-recovery integration suite (`backend/test/phase4-reliability.integration.spec.ts`), and Playwright Phase 4 reliability/a11y E2E test (`frontend/e2e/phase4-reliability-a11y.spec.ts`).
- Production-like container configuration: multi-stage non-root `backend/Dockerfile` (`migrator` + `runner`), unprivileged Nginx `frontend/Dockerfile` & `frontend/nginx.conf`, isolated internal-network `docker-compose.prod.yml`, `scripts/smoke-docker.mjs`, and `ADR-016`–`ADR-019` + `PERFORMANCE_REPORT.md`.

### Changed
- `DocumentRoomManager` & `DocumentPersistenceService` now execute bounded micro-batched group commits (`COLLAB_PERSIST_MODE=batched|sequential`, default `2 ms` window / `64` max updates) with isolated `previewDoc` staging, single-SQL `CollaborationAuthService.getBatchCommitAuthState` validation, `SELECT ... FOR UPDATE` compaction/restore locks, debounced compaction (`200 ms`), and `onModuleDestroy` batch flush (cut DB txs `-90.4%`, server p50 ack `-90.8%`, sustained `10x10/s` p50 `-94.0%`).
- `SearchService` now runs staged InitPlan FTS queries (`SEARCH_MODE=optimized|legacy`) with conditional `pg_trgm` fallback and deferred `ts_headline` evaluation (cut 1,500-item Phase 3 p50 `-73.4%` to `41.20 ms` and 5,000-item p50 `-55.8%` to `46.81 ms`).
- Expanded `.github/workflows/ci.yml` with Prisma 7 `--config prisma7.config.ts` flags, aligned production audits, Playwright E2E job, and Docker build job.
- `AuthController` supports optional `COOKIE_SECURE` env override and frontend socket helpers normalize empty `VITE_WS_URL` cleanly for same-origin Nginx reverse-proxy deployments.

### Fixed
- `ISS-009`: Replaced native `autoFocus` with `data-autofocus` across modal forms (`CreateWorkspaceModal`, `ConfirmDialog`, `DocumentTree`) handled by `useFocusTrap.ts` so `Escape` cleanly restores focus to the triggering control.
- Emitted `user.sessions_revoked` (`logoutAll` / password change) and `document.archive_changed` via `CollaborationEventsService` so active Socket.IO rooms terminate or enforce read-only access immediately.

## [0.3.0-phase3] — 2026-12-08

### Added
- Prisma migration `20261208180000_add_phase3_productivity_features` adding `TaskPriority.NONE`, `NotificationType.TASK_UPDATED/ROLE_CHANGED`, board/column/task archive & completion/version/labels/boardId columns, `Comment.mentionedUserIds/editedAt`, `Notification.dedupeKey/metadata`, `pg_trgm` extension, GIN `to_tsvector('english', ...)` indexes, and `gin_trgm_ops` indexes.
- Backend `ActivityModule` (`GET /api/v1/workspaces/:workspaceId/activity`), `NotificationsModule` (`/api/v1/notifications*` with transactional `createMany({ skipDuplicates: true })` deduplication and live workspace isolation), `CommentsModule` (`/documents/:id/comments`, `/tasks/:id/comments`, `/comments/:id*` with `@[Name](uuid)` validation), `BoardsModule` (`/boards*`, `/tasks*`, `/workspaces/:id/tasks/mine`, `/workspaces/:id/dashboard` with row-locked moves, gapped `1024` rebalancing, and `expectedVersion` `409 Conflict` checks), and `SearchModule` (`GET /api/v1/workspaces/:workspaceId/search`).
- Socket.IO real-time extensions in `CollaborationGateway`: automatic `user:<userId>` room join, authorized `board:join`/`board:leave`, post-commit `board:event`, `notification:new/read/read-all`, `comment:event`, and live `board:role-updated` / `board:access-revoked`.
- Frontend Productivity UI: `@dnd-kit` Kanban boards (`BoardsListPage`, `BoardDetailPage` with keyboard move + safe column deletion + optimistic conflict rollback + live Socket.IO sync), `TaskDetailDrawer`, `MyTasksPage`, `CommentThreadPanel` (in task drawer and `DocumentEditorPage`), `NotificationBell` + `NotificationsPage`, `CommandSearchModal` (`Ctrl/Cmd+K`), `WorkspaceActivityPage`, live `WorkspaceOverviewPage` dashboard, and `WorkspaceSocketClient`.
- Phase 3 unit tests (`notifications`, `comments`, `boards`, `search`), live concurrency & Socket.IO integration tests (`backend/test/phase3-productivity.integration.spec.ts`), multi-browser Playwright E2E suite (`frontend/e2e/phase3-productivity.spec.ts`), ADRs (`ADR-011`–`ADR-015`), and Phase 3 benchmarks (`scripts/benchmark-phase3.mjs`).

### Fixed
- Serialized `DocumentRoomManager.restoreVersion` inside `activeRoom.persistQueue` (`205cd10`) so concurrent edits cannot race a snapshot restore.
- Replaced `oxlint` `no-control-regex` pattern in comment parsing with an explicit character-code filter (`5e87d76`).
- `ISS-008`: Quoted empty `StartSel="", StopSel=""` options inside `SearchService` `ts_headline` SQL calls to eliminate PostgreSQL `SQLSTATE 42601` syntax errors (`56b58a0`).

## [0.2.0-phase2] — 2026-12-08

### Added
- Prisma migration `20261208170449_add_document_generation_and_archived_at` adding `generation` epoch tracking and `archivedAt` timestamps to `documents`.
- NestJS `DocumentsModule` (`/api/v1/workspaces/:workspaceId/documents*`, `/api/v1/documents/*`) supporting workspace-scoped CRUD, nested hierarchy trees, cycle-preventing document moves, archive/restore, permanent deletion, and RBAC enforcement.
- NestJS `CollaborationModule` (`/collaboration` Socket.IO namespace): `CollaborationGateway`, `CollaborationAuthService`, `CollaborationEventsService`, `DocumentRoomManager`, `DocumentPersistenceService`, and Redis-backed `PresenceService` (`90 s` TTL hashes).
- Document Version History & Restoration API (`/api/v1/documents/:id/versions*`) with named/manual snapshots, auto pre-restore backups, transactional `generation + 1` isolation, and live `document:restored` broadcast.
- Frontend collaborative editing stack (`Tiptap v3`, `Yjs`, `socket.io-client`): `YjsSocketProvider`, nested `DocumentTree` sidebar, breadcrumbs, `EditorToolbar` (with safe link URL sanitization), `CollaborativeEditor` with `CollaborationCaret`, collaborator avatar badges, connection/save status pills, and `VersionHistoryDrawer`.
- Unit tests (`documents.service.spec.ts`, `crdt-convergence.spec.ts`, `document-room.manager.spec.ts`, `presence.service.spec.ts`), live Postgres/Redis + Socket.IO integration & security tests (`concurrency.integration.spec.ts`, `documents-collaboration.integration.spec.ts`), multi-user Playwright E2E suite (`frontend/e2e/phase2-collaboration.spec.ts`), ADRs (`ADR-006`–`ADR-010`), and Phase 2 benchmark suite (`scripts/benchmark-phase2.mjs`).

### Changed
- Extracted `useAuth`, `useTheme`, and `useToast` into `frontend/src/hooks/*` and `frontend/src/context/contexts.ts` to eliminate all 7 Phase 1 `oxlint` warnings (now 0 warnings, 0 errors).

### Fixed
- `ISS-003`: Fixed concurrent workspace ownership transfer race under `READ COMMITTED` using an atomic conditional `updateMany` check inside `prisma.$transaction`.
- `ISS-004`: Moved Socket.IO authentication into `CollaborationGateway.afterInit` `server.use(...)` middleware so clients cannot emit `document:join` before authentication finishes.
- `ISS-005`: Disconnected Socket.IO explicitly on browser `offline` and resynchronized `connected` status on `online` recovery.
- `ISS-006`: Tracked pre-connect/offline edits with `hasLocalUnsyncedEdits` instead of orphaned `pendingAckIds` UUIDs so `SaveStatus` settles cleanly at `Saved`.
- `ISS-007`: Drained child `stdio` pipes asynchronously and removed `spawnSync` blocking in `scripts/run-e2e.mjs` (plus `stdio: 'ignore'` in `scripts/benchmark-phase2.mjs` and `forceNew: true` in `YjsSocketProvider`), eliminating Windows pipe-buffer event-loop stalls during multi-test E2E runs.

## [0.1.0-phase1] — 2026-12-08

### Added
- Dedicated `syncspace` Git repository, engineering documentation suite, ADRs (`ADR-001`–`ADR-005`), and `DATABASE_DESIGN.md`.
- Docker Compose infrastructure for PostgreSQL 16 and Redis 7 (`5432` and `6380`) plus initial Prisma migration (`20261208164018_init`) across 14 relational tables.
- NestJS 11 backend (`backend/`) with strict TypeScript, Swagger (`/api/docs`), `RequestIdMiddleware`, `AllExceptionsFilter`, `Helmet`, rate limiting, and live `/api/v1/health` probe.
- Authentication module (`/api/v1/auth/*`): Argon2id hashing, in-memory short-lived access JWT, atomic SHA-256 rotating refresh cookies (`HttpOnly`, `SameSite=Lax`) with family reuse revocation, `CsrfOriginGuard`, `logout`, and `logout-all`.
- User profile management (`/api/v1/users/me`, `/users/me/password`) with atomic active-session revocation on password change.
- Multi-tenant Workspaces & RBAC (`/api/v1/workspaces/*`): centralized `OWNER`/`ADMIN`/`EDITOR`/`VIEWER` permission matrix, live PostgreSQL membership guard, ownership transfer, and last-owner protection.
- Team invitation system (`/api/v1/workspaces/:id/invitations`, `/invitations/accept`): 32-byte CSPRNG tokens stored as SHA-256 hashes, 7-day expiration, recipient email verification, anti-replay, and copyable invite links.
- React 19 + TypeScript + Vite 8 + Tailwind CSS v4 frontend (`frontend/`) with single-flight + Web Locks/BroadcastChannel refresh coordination, Login, Register, Invitation Acceptance, Profile Settings, collapsible AppShell, workspace switcher, Members/Invites management, Workspace Settings, and dark/light themes.
- Jest unit tests (24 specs), live PostgreSQL+Redis integration & security regression tests (10 specs), Playwright E2E suite (`frontend/e2e/phase1.spec.ts`), Phase 1 benchmark script (`scripts/benchmark-phase1.mjs`), and GitHub Actions CI workflow (`.github/workflows/ci.yml`).

### Fixed
- `ISS-001`: Standardized backend on NestJS 11 CommonJS + Prisma `moduleFormat = "cjs"` for Jest compatibility on Node `v24.8.0`.
- `ISS-002`: Committed `EXPIRED` invitation status outside the aborted acceptance transaction so expired attempts persist cleanly while returning `400 Bad Request`.
