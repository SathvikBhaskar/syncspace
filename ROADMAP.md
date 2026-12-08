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

## Phase 4 — Professional Polish & Quality Gate (Days 17–21)

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P4-01 | UI polish, dark/light themes, responsive & accessible flows | P3-04 | PLANNED | — | — | Consistent design tokens, loading/empty/error states, confirmation dialogs, keyboard navigation. |
| P4-02 | Comprehensive unit, integration, security & Playwright E2E suite | P4-01 | PLANNED | — | — | Auth, authz escalation, workspace isolation, concurrent editing, reconnection, version restore, Kanban concurrency tests executed and logged in `TEST_REPORT.md`. |
| P4-03 | Full-stack Docker Compose & GitHub Actions CI/CD pipeline | P4-02 | PLANNED | — | — | Clean build, lint, typecheck, test workflow in CI; fresh clone startup verified via Docker. |
| P4-04 | Run genuine benchmarks & populate `BENCHMARKS.md` | P4-03 | PLANNED | — | — | Reproducible latency/throughput/memory benchmarks recorded with raw metrics and hardware/OS metadata. |
| P4-05 | Final audit, documentation review, `INTERVIEW_PREPARATION.md`, `FINAL_REPORT.md` | P4-04 | PLANNED | — | — | Complete codebase audit, `npm audit`, README + architecture diagrams + demo instructions verified. |

---

## Pending Work & Known Blockers

- **Phase 1, Phase 2 & Phase 3 Complete:** All Phase 1 (`P1-01`–`P1-06`), Phase 2 (`P2-01`–`P2-13`), and Phase 3 (`P3-01`–`P3-14`) tasks are `VERIFIED` and documented in `PHASE_1_ACCEPTANCE_REPORT.md`, `PHASE_2_ACCEPTANCE_REPORT.md`, and `PHASE_3_ACCEPTANCE_REPORT.md`.
- **Host Port Mapping Note:** Docker Redis binds to host port `6380` (`6380:6379`) and NestJS binds to `PORT=3001` so existing unrelated processes on host ports `6379` and `3000` remain undisturbed (`TD-001`).
- **Next Planned Action:** Await project owner authorization to begin **Phase 4 (`P4-01`–`P4-05` — UI/accessibility polish, collaboration persistence queue micro-batching & search query optimization (`TD-008`), frontend bundle code-splitting (`TD-007`), full-stack Docker Compose/CI verification, and `FINAL_REPORT.md`)**.
