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
| P2-01 | Document management and hierarchy (CRUD, tree, move, archive/restore) | P1-06 | IN PROGRESS | 2026-12-08 | — | Workspace-scoped document CRUD & tree APIs; same-workspace parent validation; cycle prevention; RBAC enforced; automated tests pass. |
| P2-02 | Rich text editor (Tiptap v3 integration) | P2-01 | PLANNED | — | — | Tiptap renders headings, formatting, lists, task lists, code blocks, links, undo/redo, read-only mode, safe link handling. |
| P2-03 | Yjs CRDT integration | P2-01 | PLANNED | — | — | Unique `Y.Doc` per active session, binary updates, state vector sync, deterministic convergence without HTML replacement. |
| P2-04 | Authenticated WebSocket gateway (Socket.IO) | P1-05, P2-01 | PLANNED | — | — | JWT auth on handshake, allowed-origin check, room authz, message size limits, rate limits, documented event contract. |
| P2-05 | Real-time document synchronization engine | P2-03, P2-04 | PLANNED | — | — | Single-flight room initialization, bounded queues, update validation & broadcast, clean lifecycle & teardown. |
| P2-06 | Live cursors and user presence | P2-04, P2-05 | PLANNED | — | — | Yjs Awareness cursors/selections bound to authenticated identity; Redis ephemeral presence with TTL & disconnect cleanup. |
| P2-07 | Persistent collaborative document storage | P2-05 | PLANNED | — | — | Binary updates persisted in PostgreSQL `document_updates`; ack only after DB commit; safe snapshot compaction without data loss. |
| P2-08 | Reconnection and network interruption handling | P2-05, P2-07 | PLANNED | — | — | Automatic reconnect with JWT refresh, state-vector resync, buffered offline-tab edits gated by live authz, explicit status indicators. |
| P2-09 | Document snapshots and version history | P2-07 | PLANNED | — | — | Named & automatic snapshots (`document_versions`), preview, and generation-safe restoration without corrupting active clients. |
| P2-10 | Document-level authorization | P2-04, P2-05, P2-09 | PLANNED | — | — | Consistent backend RBAC across REST & WS; `VIEWER` blocked; live role downgrade & member removal enforced on active sockets. |
| P2-11 | Frontend workspace integration & polish | P2-01..P2-10 | PLANNED | — | — | Nested document tree in sidebar, breadcrumbs, editor toolbar, collaborator avatars, cursors, sync status, version history drawer. |
| P2-12 | Concurrency, CRDT & security regression testing | P2-11 | PLANNED | — | — | Unit, CRDT convergence, live Postgres/Redis + Socket.IO integration, security regression, and multi-browser Playwright E2E tests pass. |
| P2-13 | Phase 2 performance benchmarking & acceptance gate | P2-12 | PLANNED | — | — | Reproducible collaboration benchmarks recorded in `BENCHMARKS.md`; docs/ADRs synced; `PHASE_2_ACCEPTANCE_REPORT.md` produced. |

---

## Phase 3 — Productivity Features (Days 11–16)

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P3-01 | Implement Kanban task board (boards, columns, tasks, ordering) | P1-06 | PLANNED | — | — | Real-time/transactional card moves, priority/assignee/due date updates; role checks & concurrent move safety. |
| P3-02 | Implement document version history & safe restoration | P2-04 | PLANNED | — | — | Snapshots captured on milestones/manual save; diff/preview view; restoring a version updates collaborative Yjs state without corrupting active clients. |
| P3-03 | Implement document comments, `@mentions`, and notifications | P2-01, P1-06 | PLANNED | — | — | Threaded comments on docs/tasks; `@mention` parsing triggers persistent + real-time notifications; mark-as-read flow. |
| P3-04 | Implement global search & workspace activity logs | P2-01, P3-01 | PLANNED | — | — | Indexed search across workspace docs & tasks; immutable activity feed for key workspace actions. |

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

- **Phase 1 Complete:** All Phase 1 tasks (`P1-01` through `P1-06`) are `VERIFIED` and summarized in `PHASE_1_ACCEPTANCE_REPORT.md`.
- **Host Port Mapping Note:** Docker Redis binds to host port `6380` (`6380:6379`) and NestJS binds to `PORT=3001` so existing unrelated processes on host ports `6379` and `3000` remain undisturbed.
- **Next Planned Action:** Await project owner authorization to begin Phase 2 (`P2-01`: Document CRUD & workspace document tree API + UI).
