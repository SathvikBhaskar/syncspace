# SyncSpace — Guided Codebase Tour (`P5-13`)

Follow this reading order to understand SyncSpace from infrastructure and authentication up through CRDT collaboration, search optimization, and frontend coordination.

---

## Stage 1: Application Wiring, Configuration & Security Pipeline
1. **`backend/src/config/env.validation.ts`** (`EnvironmentVariables`, `validateEnv`): Validates PostgreSQL, Redis, JWT secrets (`MinLength(32)`), `CORS_ORIGIN`, `COOKIE_SECURE`, and port config strictly at startup.
2. **`backend/src/main.ts` & `backend/src/app.module.ts`**: Configures `Helmet`, `cookieParser`, `CORS`, global `/api/v1` prefix, Swagger `/api/docs`, global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`), `AllExceptionsFilter`, `ThrottlerGuard`, and `RequestIdMiddleware`.
3. **`backend/src/health/health.controller.ts`**: Live `/api/v1/health` probe returning `200` when PostgreSQL & Redis pass or `503` degraded JSON.

## Stage 2: Authentication, Sessions & Multi-Tenant RBAC
4. **`backend/src/auth/auth.service.ts` & `auth.controller.ts`** (`register`, `login`, `refresh`, `logoutAll`): Inspect Argon2id verification + `DUMMY_PASSWORD_HASH`, SHA-256 `RefreshToken` rotation transactions (`tx.refreshToken.updateMany` reuse detection revoking entire `familyId`), and `CsrfOriginGuard` (`X-Requested-With: SyncSpace`). *Tests:* `auth.service.spec.ts`, `auth-users.integration.spec.ts`.
5. **`backend/src/workspaces/permissions.ts`, `workspaces/guards/*`, & `workspaces.service.ts`**: Inspect `ROLE_PERMISSIONS` matrix (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`), live `WorkspaceMemberGuard` lookups, atomic `transferOwnership` conditional `updateMany` (`ISS-003`), and post-commit `.then(...)` event emission. *Tests:* `permissions.spec.ts`, `workspaces-rbac-invitations.integration.spec.ts`, `concurrency.integration.spec.ts`.
6. **`frontend/src/lib/api.ts`** (`apiFetch`, `refreshSessionSingleFlight`, `performRawRefresh`): Study how the React SPA keeps access JWT strictly in memory, deduplicates tab refreshes with `refreshPromise`, acquires Web Locks (`navigator.locks`), and broadcasts sessions/logouts across tabs via `BroadcastChannel`.

## Stage 3: Yjs CRDT Real-Time Collaboration & Micro-Batch Persistence
7. **`backend/src/collaboration/collaboration.gateway.ts` & `collaboration-auth.service.ts`**: Start at `afterInit` pre-connect Socket.IO auth middleware (`ISS-004`), trace `document:join`, `document:update`, `awareness:update`, `board:join`, plus `getBatchCommitAuthState` single-SQL `JOIN` authorization.
8. **`backend/src/collaboration/document-room.manager.ts`**: The heart of SyncSpace's real-time engine — inspect single-flight `initPromises`, `2 ms / 64` `scheduleBatchFlush`, isolated `previewDoc` staging (rejecting corrupt updates without tainting `room.doc`), `generation` epoch fencing, debounced compaction (`compactionPromise`), `onModuleDestroy` batch flush, and `BatchAuthorizationError`.
9. **`backend/src/collaboration/document-persistence.service.ts` & `presence.service.ts`**: Inspect `appendUpdatesBatch` (`createManyAndReturn` inside `prisma.$transaction`), `SELECT ... FOR UPDATE` row locks inside `compactUpdates` and `restoreVersion`, and `90 s` TTL Redis presence hashes. *Tests:* `document-room.manager.spec.ts`, `phase4-collaboration-races.integration.spec.ts`, `phase4-reliability.integration.spec.ts`.
10. **`frontend/src/lib/yjs-socket-provider.ts` & `frontend/src/pages/DocumentEditorPage.tsx`**: Inspect binary `Y.Doc` delta transport, `hasLocalUnsyncedEdits` + `pendingAckIds` (`ISS-006`), `offline`/`online` reconnect state-vector resync (`ISS-005`), and `restoreSeed` generation replacement. *Tests:* `frontend/e2e/phase2-collaboration.spec.ts`.

## Stage 4: Kanban Concurrency, Search Optimization & Productivity
11. **`backend/src/boards/boards.service.ts`** (`moveTask`, `createColumn`, `deleteColumn`): Inspect deterministic ascending `board_columns FOR UPDATE` locking preventing AB/BA deadlocks, live `CONTENT_WRITE` transaction revalidation, `1024`-gapped positioning + rebalance, and `expectedVersion` `409 Conflict` responses. *Tests:* `boards.service.spec.ts`, `phase3-productivity.integration.spec.ts`.
12. **`backend/src/notifications/notifications.service.ts` & `comments/comments.service.ts`**: Trace `createMany({ skipDuplicates: true })` (`dedupeKey` idempotency inside outer transactions) and `@[Display Name](uuid)` mention validation against `workspace_members`.
13. **`backend/prisma/migrations/20261209000000_phase4_search_optimization/migration.sql` & `backend/src/search/search.service.ts`**: Inspect stored generated weighted `search_vector` GIN columns, scalar `(SELECT tsq FROM fts_query)` `InitPlan` queries, conditional `pg_trgm` fallback, and deferred `ts_headline`. *Tests:* `phase4-search-correctness.integration.spec.ts`.

## Stage 5: Frontend Splitting, A11y & Container Config
14. **`frontend/src/App.tsx`, `frontend/vite.config.ts`, `frontend/src/components/ChunkErrorBoundary.tsx`, & `frontend/src/hooks/useFocusTrap.ts`**: Trace `React.lazy` route splitting, Rolldown `codeSplitting.groups`, modal focus trapping/restoration (`data-autofocus` `ISS-009`), and `AppShell.tsx` responsive layout. *Tests:* `phase4-reliability-a11y.spec.ts`, `phase5-landing-responsive.spec.ts`.
15. **`backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, `docker-compose.prod.yml`, & `.github/workflows/ci.yml`**: Inspect multi-stage `migrator`/`runner` separation, unprivileged Nginx `/api/` + `/socket.io/` upgrade proxying, internal network isolation, and CI jobs.
