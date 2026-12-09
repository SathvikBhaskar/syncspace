# SyncSpace — Project Roadmap

## Project Objectives & Scope

Build **SyncSpace**, a real-time collaborative workspace combining selected core capabilities of Notion (rich-text collaborative documents + version history), Google Docs (simultaneous CRDT editing + live cursors + comments), and Trello (Kanban task boards) with multi-tenant workspace isolation and role-based access control.

**Scope boundaries:**
- Genuine backend persistence, WebSocket synchronization, CRDT conflict resolution (Yjs), Redis presence/caching, JWT + refresh token rotation, and automated testing.
- Zero paid services (`₹0` local development budget) and no unnecessary AI integrations.

## Task Status Legend

- `PLANNED` — Scheduled, not started.
- `IN PROGRESS` — Currently under active implementation.
- `BLOCKED` — Waiting on a dependency or environment constraint.
- `IMPLEMENTED` — Code written, awaiting full verification/tests.
- `VERIFIED` — Tested and verified against acceptance criteria.
- `DEFERRED` — Postponed with documented rationale.

---

## Phase 1 — Foundation (Days 1–4)

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P1-01 | Inspect dev environment, create repo & mandatory docs | None | VERIFIED | 2026-12-08 | 2026-12-08 | Git repo initialized; all 18 doc artifacts & ADRs created; `.gitignore` and `.env.example` in place. |
| P1-02 | Design initial PostgreSQL & Prisma schema | P1-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Normalized schema covering users, sessions/refresh tokens, workspaces, memberships, invitations, documents, versions, comments, boards, columns, tasks, notifications, activity logs; initial migration applied cleanly to `syncspace_dev` and `syncspace_test`; `DATABASE_DESIGN.md` synchronized. |
| P1-03 | Initialize NestJS backend & Vite React TS frontend | P1-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Strict TS enabled; `oxlint` & `nest build` pass; Jest unit (`24/24`) & e2e (`1/1`) pass; Swagger docs wired at `/api/docs`; frontend builds cleanly with Tailwind CSS dark/light theme. |
| P1-04 | Configure Docker Compose (PostgreSQL + Redis) & verify env | P1-02, P1-03 | VERIFIED | 2026-12-08 | 2026-12-08 | `docker-compose.yml` starts Postgres 16 (`5432`) & Redis 7 (`6380`) healthy; container restart persistence verified; live `/api/v1/health` returns `200`; `infra.integration.spec.ts` passes (`4/4`). |
| P1-05 | Implement authentication & user profile management | P1-04 | VERIFIED | 2026-12-08 | 2026-12-08 | Argon2id password hashing; short-lived access JWT; rotating SHA-256 refresh tokens in HttpOnly cookie with reuse family revocation; CSRF origin guard; rate limiting; profile & password change; unit, live integration, and E2E tests pass. |
| P1-06 | Implement workspace, member RBAC, and team invitation management | P1-05 | VERIFIED | 2026-12-08 | 2026-12-08 | Multi-tenant workspace isolation enforced on backend; centralized permission matrix (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`); ownership transfer & last-owner protection; SHA-256 hashed email-bound invitations; frontend workspace shell & Playwright E2E pass. |

---

## Phase 2 — Real-Time Collaboration (Days 5–10)

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P2-01 | Document management and hierarchy (CRUD, tree, move, archive/restore) | P1-06 | VERIFIED | 2026-12-08 | 2026-12-08 | Workspace-scoped document CRUD & tree APIs; same-workspace parent validation; cycle prevention; RBAC enforced; `documents.service.spec.ts` & integration/E2E pass. |
| P2-02 | Rich text editor (Tiptap v3 integration) | P2-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Tiptap v3.35.2 renders headings, formatting, lists, task lists, code blocks, links, undo/redo, read-only mode, safe URL scheme sanitization (`frontend/src/lib/url.ts`). |
| P2-03 | Yjs CRDT integration | P2-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Unique `Y.Doc` per active session, binary `Uint8Array` state-vector diff sync, deterministic convergence verified in `crdt-convergence.spec.ts`, integration & multi-browser E2E. |
| P2-04 | Authenticated WebSocket gateway (Socket.IO) | P1-05, P2-01 | VERIFIED | 2026-12-08 | 2026-12-08 | JWT handshake auth in `/collaboration` namespace middleware (`ISS-004`), allowed-origin check, room authz, 256 KB/8 KB size bounds, 60/s & 30/s rate limits. |
| P2-05 | Real-time document synchronization engine | P2-03, P2-04 | VERIFIED | 2026-12-08 | 2026-12-08 | `DocumentRoomManager` single-flight room initialization, bounded 200-item persist queue, malformed/stale checks, duplicate diff filter, idle eviction (`unit` & `integration`). |
| P2-06 | Live cursors and user presence | P2-04, P2-05 | VERIFIED | 2026-12-08 | 2026-12-08 | Yjs Awareness cursors/selections (`@tiptap/extension-collaboration-caret`) bound to authenticated identity; Redis 90s TTL presence + disconnect/revocation cleanup. |
| P2-07 | Persistent collaborative document storage | P2-05 | VERIFIED | 2026-12-08 | 2026-12-08 | Binary updates persisted in PostgreSQL `document_updates`; ack strictly after DB commit (`PERSISTENCE_FAILED` tested); snapshot compaction at 50 updates (`id <= maxId`). |
| P2-08 | Reconnection and network interruption handling | P2-05, P2-07 | VERIFIED | 2026-12-08 | 2026-12-08 | Auto-reconnect with JWT refresh (`connect_error` / online recovery), state-vector resync, offline-buffered `Y.Doc` edits (`ISS-005`, `ISS-006`) pushed only if still authorized. |
| P2-09 | Document snapshots and version history | P2-07 | VERIFIED | 2026-12-08 | 2026-12-08 | Named & auto-backup snapshots (`document_versions`), content preview, generation-bumped restoration (`generation + 1`) broadcast to active editors cleanly. |
| P2-10 | Document-level authorization | P2-04, P2-05, P2-09 | VERIFIED | 2026-12-08 | 2026-12-08 | Backend RBAC enforced across REST & WS; `VIEWER` edits rejected (`FORBIDDEN`); live role downgrade (`EDITOR -> VIEWER`), removal & delete enforced on active sockets. |
| P2-11 | Frontend workspace integration & polish | P2-01..P2-10 | VERIFIED | 2026-12-08 | 2026-12-08 | Collapsible nested `DocumentTree`, breadcrumbs, formatting toolbar, collaborator avatars/cursors, connection/save status badges, and `VersionHistoryDrawer`. |
| P2-12 | Concurrency, CRDT & security regression testing | P2-11 | VERIFIED | 2026-12-08 | 2026-12-08 | Jest unit (`10` suites, `37` tests), live Postgres/Redis+Socket.IO integration (`5` suites, `17` tests), backend e2e (`1/1`), Playwright multi-user E2E (`5/5` twice cleanly). |
| P2-13 | Phase 2 performance benchmarking & acceptance gate | P2-12 | VERIFIED | 2026-12-08 | 2026-12-08 | `benchmark-phase2.mjs` measured 2–50 concurrent editors in `BENCHMARKS.md`; docs/ADRs (`ADR-006`–`ADR-010`) synced; `PHASE_2_ACCEPTANCE_REPORT.md` delivered. |

---

## Phase 3 — Productivity Features (Days 11–16)

> Note: Original placeholder `P3-02` (Document version history & restoration) was delivered early in Phase 2 (`P2-09`). The reconciled Phase 3 breakdown below uses `P3-01`–`P3-14`.

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P3-01 | Kanban board management (`BoardsModule`) | P1-06 | VERIFIED | 2026-12-08 | 2026-12-08 | Workspace-scoped board CRUD, archive/restore, atomic default columns, strict workspace isolation & `VIEWER` read-only enforcement. |
| P3-02 | Task & column management | P3-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Column create/rename/delete (safe non-empty task migration required via `moveToColumnId`), task CRUD, priority/deadline/completion, filtering/sorting. |
| P3-03 | Drag-and-drop & concurrent task reordering | P3-02 | VERIFIED | 2026-12-08 | 2026-12-08 | `@dnd-kit` drag-and-drop + keyboard move; optimistic UI rollback on conflict; deterministic row-locked transactions (`board_columns FOR UPDATE`) + `version` `409 Conflict` check + gapped rebalance (`1024`). |
| P3-04 | Real-time board synchronization | P3-03, P2-04 | VERIFIED | 2026-12-08 | 2026-12-08 | Authorized Socket.IO `board:<id>` subscriptions broadcasting committed `board:event` mutations; removed members receive `board:access-revoked` and are unsubscribed live. |
| P3-05 | Task assignments, labels & deadlines | P3-02 | VERIFIED | 2026-12-08 | 2026-12-08 | Validated same-workspace assignees, labels, due dates, assignment notifications, My Tasks view (`/workspaces/:id/tasks/mine`). |
| P3-06 | Document & task comments | P3-02, P2-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Unified threaded comment system for docs/tasks, author edit, moderator delete, resolve/reopen, cursor pagination (`CommentThreadPanel`). |
| P3-07 | User mentions (`@mentions`) | P3-06 | VERIFIED | 2026-12-08 | 2026-12-08 | `@` member autocomplete, stable `@[Name](userId)` ID tokens validated on backend against `workspace_members`, safe pill rendering, member mention notifications. |
| P3-08 | Persistent notifications (`NotificationsModule`) | P3-05, P3-07 | VERIFIED | 2026-12-08 | 2026-12-08 | PostgreSQL-backed notifications (assignments, task updates, mentions, replies, role changes) with `dedupeKey` `skipDuplicates`, unread count, mark read/all read, live membership read isolation. |
| P3-09 | Real-time notifications & notification center UI | P3-08, P2-04 | VERIFIED | 2026-12-08 | 2026-12-08 | Authenticated `user:<id>` Socket.IO delivery (`notification:new/read/read-all`), reconnect catch-up, header bell badge (`NotificationBell`), dropdown & `/notifications` inbox page. |
| P3-10 | Global workspace search | P2-01, P3-02 | VERIFIED | 2026-12-08 | 2026-12-08 | PostgreSQL FTS (`GIN` `to_tsvector`) + `pg_trgm` across docs, boards, tasks; immediate synchronous `plainText` freshness on Yjs commit; `Ctrl/Cmd+K` `CommandSearchModal`. |
| P3-11 | Workspace activity history (`ActivityModule`) | P3-02, P2-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Paginated non-sensitive audit feed for workspace/doc/board/task actions (`activity_logs` + `WorkspaceActivityPage`). |
| P3-12 | Workspace dashboard & shell integration | P3-01..P3-11 | VERIFIED | 2026-12-08 | 2026-12-08 | Genuine `/dashboard` overview stats (recent docs/boards, my tasks, upcoming deadlines, completion counts, activity, unread notifications) & sidebar/topbar navigation. |
| P3-13 | Phase 3 testing & security verification | P3-12 | VERIFIED | 2026-12-08 | 2026-12-08 | Unit, concurrency (all 6 move scenarios), FTS/freshness, Socket.IO real-time integration, & multi-browser Playwright E2E + Phase 1–2 regressions pass. |
| P3-14 | Phase 3 benchmarking & acceptance gate | P3-13 | VERIFIED | 2026-12-08 | 2026-12-08 | `benchmark-phase3.mjs` search/Kanban/notification metrics recorded in `BENCHMARKS.md`; ADRs (`ADR-011`–`ADR-015`) & docs synced; `PHASE_3_ACCEPTANCE_REPORT.md` delivered. |

---

## Phase 4 — Performance Optimization, Reliability, Security & Container Verification

> Note: Phase 4 expands the original `P4-01`–`P4-05` placeholders into `P4-01`–`P4-16`; final portfolio polish, remote GitHub CI execution, and `FINAL_REPORT.md` belong to Phase 5.

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P4-01 | Collaboration pipeline profiling | P3-14 | VERIFIED | 2026-12-09 | 2026-12-09 | Instrument `DocumentRoomManager`, `DocumentPersistenceService`, and `CollaborationGateway`; stage latency breakdown recorded in `BENCHMARKS.md`. |
| P4-02 | Micro-batching & durable group commits | P4-01 | VERIFIED | 2026-12-09 | 2026-12-09 | Bounded per-doc micro-batching (`COLLAB_PERSIST_MODE=batched\|sequential`), durable ack after commit, isolated `previewDoc`, single-SQL batch auth, shutdown flush. |
| P4-03 | Collaboration auth & restoration race tests | P4-02 | VERIFIED | 2026-12-09 | 2026-12-09 | Unit (`document-room.manager.spec.ts`) & live integration (`phase4-collaboration-races.integration.spec.ts`) covering all 10 downgrade, `logoutAll`, archive, restore, DB failure & reconnect races. |
| P4-04 | Collaborative editing benchmark comparison | P4-03 | VERIFIED | 2026-12-09 | 2026-12-09 | 16-config parameter sweep + 3-rep `sequential` vs `batched` (`2 ms / 64`, 2–50 editors + sustained 10-editor rates) recorded in `BENCHMARKS.md`. |
| P4-05 | PostgreSQL search profiling (`EXPLAIN ANALYZE`) | P3-14 | VERIFIED | 2026-12-09 | 2026-12-09 | `EXPLAIN (ANALYZE, BUFFERS)` query plans across 200–5,000 items (`scripts/profile-search.mjs`) identifying sequential scans and `to_tsvector`/`ts_headline` overhead. |
| P4-06 | Search query optimization & correctness dataset | P4-05 | VERIFIED | 2026-12-09 | 2026-12-09 | Stored generated `search_vector` + GIN indexes (`20261209000000_phase4_search_optimization`), staged InitPlan FTS + conditional `pg_trgm` fallback, deferred `ts_headline`, 11-category correctness test + freshness verified. |
| P4-07 | Search benchmark comparison | P4-06 | VERIFIED | 2026-12-09 | 2026-12-09 | Controlled & exact Phase 3 dataset comparisons (`legacy` vs `optimized`) recorded in `BENCHMARKS.md` (-73.4% at 1,500 items, -55.8% at 5,000 items). |
| P4-08 | Frontend performance & route payload profiling | P3-14 | VERIFIED | 2026-12-09 | 2026-12-09 | Playwright/Vite resource profiling (`scripts/profile-frontend.mjs`) on `/login`, dashboard, board, and document editor routes recorded in `BENCHMARKS.md`. |
| P4-09 | Frontend route-based code splitting | P4-08 | VERIFIED | 2026-12-09 | 2026-12-09 | `React.lazy` routes + `ChunkErrorBoundary` + `CommandSearchModal` lazy load + Vite 8 `codeSplitting.groups` (-68.9% `/login`, -60.7% dashboard gzip JS). |
| P4-10 | Reliability & fault-recovery verification | P4-02, P4-06, P4-09 | VERIFIED | 2026-12-09 | 2026-12-09 | `phase4-reliability.integration.spec.ts` (3/3: shutdown flush, PG outage rollback, degraded `/health`) + `phase4-reliability-a11y.spec.ts` verified. |
| P4-11 | Comprehensive security & dependency audit | P4-10 | VERIFIED | 2026-12-09 | 2026-12-09 | Re-ran `npm audit` / `--omit=dev` (backend 25 all / 3 high `--omit=dev` prisma; frontend 3 high `ws` browser-unexposed), verified 0 tracked secrets & 0 hardcoded credentials (`SECURITY.md`). |
| P4-12 | Accessibility & functional UI polish | P4-09 | VERIFIED | 2026-12-09 | 2026-12-09 | `useFocusTrap.ts` (`data-autofocus` fix `ISS-009`), Escape focus restoration, `aria-live="polite"`, `prefers-reduced-motion`, `:focus-visible`, verified in E2E. |
| P4-13 | Production-like Docker deployment verification | P4-11, P4-12 | IMPLEMENTED | 2026-12-09 | 2026-12-09 | Multi-stage non-root Dockerfiles, `nginx.conf`, internal-network `docker-compose.prod.yml` (`config` exit 0), & live `nginx:latest` + prod backend `smoke-docker.mjs --local-nginx` PASS; external Docker Hub base pulls locally blocked by `auth.docker.io` x509 proxy (`ISS-010`/`TD-009`). |
| P4-14 | CI workflow & reproducibility review | P4-13 | VERIFIED | 2026-12-09 | 2026-12-09 | Expanded `.github/workflows/ci.yml` with `--config prisma7.config.ts`, `playwright-e2e`, and `docker-build` jobs; local checks pass, remote CI pending authorized push (`P5-01`). |
| P4-15 | Extended regression test suite & acceptance gate | P4-14 | VERIFIED | 2026-12-09 | 2026-12-09 | `ADR-016`–`ADR-019`, `PERFORMANCE_REPORT.md`, `PHASE_4_ACCEPTANCE_REPORT.md`, full doc sync, and full gate (`97/97` automated tests, 2x consecutive Playwright `10/10`) verified cleanly. |
| P4-16 | Horizontal scaling evaluation | P4-04 | VERIFIED | 2026-12-09 | 2026-12-09 | Documented single-instance `Y.Doc` boundary, scale metrics, and multi-instance migration path (`ARCHITECTURE.md §7.3`, `ADR-019`, `TD-005`). |

---

## Phase 5 — Final Release, Deployment Verification & Recruiter Readiness

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P5-01 | Resolve deployment blockers (`ISS-010` / `TD-009`) | P4-13 | BLOCKED | 2026-12-09 | — | Diagnosed host `http.docker.internal:3128` x509 TLS failure (`200 OK` on Windows host); refused TLS bypass; clean Linux CI runner verification queued in `ci.yml`. |
| P5-02 | Final codebase, secret & dependency audit | P4-15 | VERIFIED | 2026-12-09 | 2026-12-09 | `FINAL_CODE_REVIEW.md` (`FCR-001`–`FCR-008`), 50-commit history scan (`0` non-test secrets, `0` machine paths), OSI license check, `npm audit` re-verified. |
| P5-03 | Complete UI/UX review & visual polish | P5-02 | VERIFIED | 2026-12-09 | 2026-12-09 | Inspected live rendered screens in Chromium; fixed `AppShell` mobile/tablet header overflow, overview dates, & `TaskDetailDrawer` Escape (`UI_REVIEW.md`). |
| P5-04 | Brand identity & lightweight public landing page | P5-03 | VERIFIED | 2026-12-09 | 2026-12-09 | Refined `favicon.svg`, `SyncSpaceLogo`, metadata, lazy `LandingPage` (`102.49 KiB` gzip, zero heavy deps). |
| P5-05 | Responsive design & accessibility verification | P5-03, P5-04 | VERIFIED | 2026-12-09 | 2026-12-09 | Verified `0px` horizontal overflow across `60/60` checks (`360px`–`1920px` x 10 routes) + `phase5-landing-responsive.spec.ts`. |
| P5-06 | Reproducible demonstration workspace seed | P5-02 | VERIFIED | 2026-12-09 | 2026-12-09 | Idempotent `scripts/seed-demo.mjs` verified (`seeded` -> `already-seeded`) with `Product Engineering Team`, 5 Yjs docs, Kanban board, comments & 4 roles. |
| P5-07 | GitHub repository preparation & hygiene | P5-01..P5-06 | VERIFIED | 2026-12-09 | 2026-12-09 | Verified clean `.gitignore`, templates, zero machine paths/secrets, permissive OSI deps; `LICENSE` (MIT recommended) pending owner approval. |
| P5-08 | Recruiter-grade `README.md` | P5-06, P5-07 | VERIFIED | 2026-12-09 | 2026-12-09 | Technical `README.md` with genuine screenshots, `architecture.svg`, honest benchmark tables, library vs custom code separation, & limitations. |
| P5-09 | Application screenshots, architecture SVG & demo walkthrough | P5-03..P5-06 | VERIFIED | 2026-12-09 | 2026-12-09 | Generated `12` PNG screenshots + `architecture.svg` + `23.6 s` `demo-walkthrough.webm` under `docs/assets/` via reproducible scripts. |
| P5-10 | Zero-cost deployment evaluation | P5-01 | VERIFIED | 2026-12-09 | 2026-12-09 | Documented free-tier WebSocket/sleep/DB limits vs local Docker + CI verification honestly in `DEPLOYMENT.md`. |
| P5-11 | CI/CD & clean-room fresh clone reproducibility | P5-07, P5-08 | IMPLEMENTED | 2026-12-09 | 2026-12-09 | Isolated fresh `git clone` clean-room `npm ci` + Prisma generate + lint/build/54 unit tests passed (`CLEAN_ROOM_RESULT=PASS`); remote GitHub Actions pending authorized push. |
| P5-12 | Resume & portfolio integration package | P5-08, P5-09 | VERIFIED | 2026-12-09 | 2026-12-09 | Created `RESUME_CONTENT.md` (all 6 variants) and `PORTFOLIO_CONTENT.md` with verified benchmarks and screenshot references. |
| P5-13 | Comprehensive interview preparation & study guide | P5-02, P5-12 | VERIFIED | 2026-12-09 | 2026-12-09 | Expanded `INTERVIEW_PREPARATION.md` across 6 domains (3 depth levels) + `ISS-001`–`ISS-010`, added `CODEBASE_TOUR.md` & 7-day `LEARNING_PLAN.md`. |
| P5-14 | Final verification suite & release reports | P5-01..P5-13 | VERIFIED | 2026-12-09 | 2026-12-09 | Final post-edit gate passed (`98/98` automated tests, 2x Playwright `11/11`, `0/0` lint, `smoke-docker.mjs --local-nginx`); `PHASE_5_ACCEPTANCE_REPORT.md` & `FINAL_REPORT.md` delivered (`CONDITIONAL PASS`). |

---

## Pending Work & Known Blockers

- **Phases 1–5 Feature & Release Closure Complete (Development Frozen):** All application workflows, optimizations, release config hardening (`1a46288`: `COOKIE_SECURE=true`, `SWAGGER_ENABLED=false`, `docker-compose.prod.local.yml`, unified Node `"engines": "^20.19.0 || ^22.12.0 || >=24.0.0"`), 59-commit history scan, transitive lockfile license audit, demo seed, UI/responsive polish, screenshots, and interview/portfolio materials verified (`98/98` tests passing post-closure).
- **External / Owner-Approval Conditions (`CONDITIONAL PASS`):**
  1. `P5-01` / `ISS-010` / `TD-009`: **Full Docker deployment remains unverified** because local Windows Docker Desktop proxy TLS (`x509` on `auth.docker.io`) blocks pulling uncached `node:22-alpine` / `nginx-unprivileged` base images locally (`docker compose` configs and `smoke-docker.mjs --local-nginx` incl. `/api/docs -> 404` passed).
  2. Remote GitHub repository creation/push & live GitHub Actions execution (including full Linux Docker stack verification) pending explicit owner authorization.
  3. Formal `LICENSE` file creation pending owner approval (MIT License text drafted in `FINAL_REPORT.md §10`).
