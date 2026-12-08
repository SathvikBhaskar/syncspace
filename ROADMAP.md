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
| P1-02 | Design initial PostgreSQL & Prisma schema | P1-01 | IMPLEMENTED | 2026-12-08 | — | Normalized schema covering users, sessions/refresh tokens, workspaces, memberships, invitations, documents, versions, comments, boards, columns, tasks, notifications, activity logs; `prisma validate` & `prisma generate` passed; `DATABASE_DESIGN.md` updated. |
| P1-03 | Initialize NestJS backend & Vite React TS frontend | P1-01 | VERIFIED | 2026-12-08 | 2026-12-08 | Strict TS enabled; `oxlint` & `nest build` pass; Jest unit (`3/3`) & e2e (`1/1`) pass; Swagger docs wired; frontend renders shell with Tailwind CSS dark/light theme and builds cleanly. |
| P1-04 | Configure Docker Compose (PostgreSQL + Redis) & verify env | P1-02, P1-03 | BLOCKED | 2026-12-08 | — | `docker-compose.yml` created for Postgres 16 & Redis 7; blocked on starting Docker Desktop (`com.docker.service`) to run `docker compose up -d` and initial `prisma migrate dev`. |
| P1-05 | Implement authentication (register, login, JWT + refresh rotation, logout) | P1-04 | PLANNED | — | — | Argon2 password hashing; short-lived access JWT; rotating hashed refresh tokens in DB; rate limiting on auth routes; unit & integration tests pass. |
| P1-06 | Implement workspace, member RBAC, and team invitation management | P1-05 | PLANNED | — | — | Multi-tenant workspace isolation enforced on backend; roles (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`); invite accept/revoke flows; authz tests pass. |

---

## Phase 2 — Real-Time Collaboration (Days 5–10)

| ID | Task | Dependencies | Status | Start | Complete | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P2-01 | Document CRUD & workspace document tree API + UI | P1-06 | PLANNED | — | — | Create, rename, archive/delete documents scoped to workspace; role checks enforced. |
| P2-02 | Integrate Tiptap rich text editor with Yjs binding | P2-01 | PLANNED | — | — | Tiptap renders with `Y.Doc` collaboration extension and clean toolbar/keyboard navigation. |
| P2-03 | Implement authenticated Socket.IO WebSocket gateway & room authz | P1-05, P2-01 | PLANNED | — | — | WS handshake verifies JWT; room join checks workspace membership & role; read-only users blocked from pushing updates. |
| P2-04 | Implement Yjs sync protocol, durable persistence & server-restart safety | P2-02, P2-03 | PLANNED | — | — | Binary Yjs state/updates persisted in PostgreSQL; updates broadcast cleanly; duplicate messages idempotent; server restart preserves edits. |
| P2-05 | Implement live user cursors & Redis-backed online presence | P2-03, P2-04 | PLANNED | — | — | Awareness states broadcast cursor positions/colors; Redis tracks active room members with TTL cleanup on disconnect. |
| P2-06 | Verify simultaneous editing, conflict resolution & reconnection | P2-04, P2-05 | PLANNED | — | — | Automated integration/E2E tests prove 2+ concurrent editors converge without overwrites and reconnect/resync cleanly. |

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

- **Environment note (2026-12-08):** Docker Desktop Service (`com.docker.service`) is currently stopped and `psql` is not installed locally; Redis 3.0.504 is installed as a Windows service. Start Docker Desktop so `docker compose up -d` can launch PostgreSQL 16 and Redis 7 containers and run `npx prisma migrate dev --name init` (`P1-04`).
- **Next Planned Action:** Start Docker Desktop, verify `docker compose up -d` + initial Prisma migration (`P1-04`), verify live `/api/v1/health` against real PostgreSQL + Redis, and begin `P1-05` (Authentication module).
