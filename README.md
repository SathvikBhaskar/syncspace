# SyncSpace

**Multi-tenant real-time collaborative workspace combining simultaneous Yjs CRDT document editing, live peer carets, concurrency-safe Kanban boards, validated `@mentions`, real-time notifications, and indexed PostgreSQL full-text search.**

[![SyncSpace CI](https://github.com/SathvikBhaskar/syncspace/actions/workflows/ci.yml/badge.svg)](https://github.com/SathvikBhaskar/syncspace/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
[![Tag v1.0.0](https://img.shields.io/badge/tag-v1.0.0-1f6feb)](https://github.com/SathvikBhaskar/syncspace/releases/tag/v1.0.0)

![SyncSpace Workspace Dashboard](docs/assets/workspace-dashboard.png)

> **Demonstration Recording:** [**Watch the `23.6 s` multi-user browser walkthrough (`docs/assets/demo-walkthrough.webm`)**](docs/assets/demo-walkthrough.webm) *(real-time CRDT editing, Kanban moves, `@mentions`, and `Ctrl+K` search captured with Playwright against seeded local demo accounts)*.

<details>
<summary>More application screenshots (Collaborative Editor, Kanban Board, Task Drawer, Command Search, Landing, Mobile)</summary>

| Collaborative Editor & Sync Status | Kanban Board (`@dnd-kit` + Row Locks) |
| :---: | :---: |
| ![Collaborative Editor](docs/assets/collaborative-editor.png) | ![Kanban Board](docs/assets/kanban-board.png) |

| Task Detail Drawer & `@mentions` | Global Command Search (`Ctrl/Cmd+K`) |
| :---: | :---: |
| ![Task Detail Drawer](docs/assets/task-details.png) | ![Command Search](docs/assets/command-search.png) |

| Public Landing Page (`102.49 KiB` gzip) | Responsive Mobile View (`390x844`) |
| :---: | :---: |
| ![Landing Page](docs/assets/landing.png) | ![Mobile Workspace](docs/assets/mobile-workspace.png) |

</details>

---

## Measured Engineering Highlights

Measured locally on Windows 11 (`Ryzen 5 5600H`, `15.34 GB RAM`, `Node v24.8.0`, local Docker Postgres 16 + Redis 7, `NODE_ENV=production`) using reproducible scripts in `scripts/` ([BENCHMARKS.md](docs/engineering/BENCHMARKS.md)):

| Metric | Baseline | Optimized | Change | Method & Honest Caveat |
| :--- | :---: | :---: | :---: | :--- |
| **Sustained `10` editors x `10/s`** | `642.22 ms` p50 | **`38.59 ms` p50** | **-94.0%** | Bounded `2 ms / 64` micro-batch group commits; `100%` converged |
| **Collaboration DB transactions** | `239` | **`23`** | **-90.4%** | Single-SQL JOIN batch RBAC + `createManyAndReturn` before ACK |
| **Repeated `50`-editor client loopback** | `786.65 ms` p50 | **`258.20 ms` p50** | **-67.2%** | Single sweep `111.08 ms`; server ack `364.13 -> 33.63 ms` (`2`-editor window adds `+18.58 ms`) |
| **Workspace search (`1,500` items)** | `155.17 ms` p50 | **`41.20 ms` p50** | **-73.4%** | Generated `search_vector` GIN + InitPlan FTS; `10/10` immediate post-Yjs hits |
| **Initial `/login` & dashboard JS (gzip)** | `318.98 KiB` | **`99.90` / `126.78 KiB`** | **-68.7% / -60.3%** | `/` landing renders at `102.49 KiB` gzip (`React.lazy` + Vite 8 chunks) |

---

## Core Features

- **Authentication & Multi-Tenant Workspaces:** Argon2id hashing, in-memory `15m` access JWTs with DB-backed `tokenVersion` revocation (`logout-all` and password change reject unexpired tokens immediately on HTTP and WebSockets), rotating `HttpOnly` refresh cookies with reuse family revocation, Web Locks + `BroadcastChannel` multi-tab coordination, CSRF origin checks, email-bound invitations, and live PostgreSQL RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
- **Simultaneous Collaborative Editing:** Tiptap v3 + Yjs binary delta sync over authenticated Socket.IO (`/collaboration`), live Awareness collaborator carets, Redis `90 s` TTL presence hashes, bounded `2 ms / 64` group commits persisted prior to acknowledgment, `50`-update compaction, offline reconnect state-vector sync, and generation-bumped document version restoration.
- **Productivity, Comments, Notifications & Search:** Multi-column Kanban boards (`@dnd-kit` drag-and-drop + keyboard movement), deterministic ascending `board_columns FOR UPDATE` locking, optimistic `Task.version` (`409 Conflict`), real-time `board:event` and `user:<id>` notification push, threaded `@[Name](uuid)` comments, idempotent `dedupeKey` notifications, activity logs, and staged PostgreSQL search (`Ctrl/Cmd+K`).

---

## System Architecture

![SyncSpace System Architecture](docs/assets/architecture.svg)

| Concern | Third-Party Library Role | Custom SyncSpace Engineering |
| :--- | :--- | :--- |
| **CRDT & Editor** | `yjs` computes CRDT merges & state vectors; `@tiptap/react` renders ProseMirror UI | Pre-connect Socket.IO JWT/`tokenVersion`/Origin middleware, bounded `2 ms / 64` micro-batch group commits, `previewDoc` staging, `FOR UPDATE` compaction, and generation-bumped snapshot restoration |
| **Transport & Cache** | `socket.io` handles framing & reconnects; `ioredis` connects to Redis 7 | Live PostgreSQL membership & archive revalidation inside commits, instant RBAC/session revocation push (`CollaborationEventsService`), and `90 s` TTL Redis presence hashes |
| **Database & Search** | `prisma` 7 & `pg` run SQL & transactions | Ascending column `FOR UPDATE` locks + `1024`-gap rebalancing (`BoardsService`), `dedupeKey` notifications, and `STORED` weighted `search_vector` GIN + InitPlan/trigram SQL (`SearchService`) |
| **Frontend UX** | `@dnd-kit/*` handles drag events; `react-router-dom` manages routes | Optimistic conflict rollback, Web Locks multi-tab refresh (`api.ts`), `ChunkErrorBoundary` lazy routes, `useFocusTrap` dialog restoration, and `0px` horizontal overflow (`360px`–`1920px`) |

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Tiptap v3, Yjs, `@dnd-kit`, Socket.IO Client ([frontend/README.md](frontend/README.md))
- **Backend:** Node.js (`^20.19.0 || ^22.12.0 || >=24.0.0`), NestJS 11, Socket.IO, Prisma 7 (`@prisma/adapter-pg`), Argon2id, Swagger/OpenAPI ([backend/README.md](backend/README.md))
- **Data & Infra:** PostgreSQL 16 (`search_vector` GIN + `pg_trgm`), Redis 7, Jest, Supertest, Playwright, Docker (multi-stage non-root), Nginx, GitHub Actions, Dependabot

---

## Quick Start

### 1. Start Local PostgreSQL & Redis (Bound Strictly to `127.0.0.1`)

```bash
cp .env.example .env
cp backend/.env.example backend/.env
docker compose up -d postgres redis
```

### 2. Install, Migrate & Build

```bash
cd backend
npm ci
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run build

cd ../frontend
npm ci
npm run build
cd ..
```

### 3. Optional Local Demonstration Seed (Blocked in Production by Default)

```bash
node scripts/seed-demo.mjs
```

Creates local fictional demo workspace `Product Engineering Team` (`owner@syncspace.demo`, `admin@syncspace.demo`, `editor@syncspace.demo`, `viewer@syncspace.demo` / `SyncSpaceDemo1!`). `seed-demo.mjs` refuses `NODE_ENV=production`, `prod`-named databases, and non-loopback hosts by default, and production Docker startup never auto-seeds demo users.

### 4. Run Dev Servers & Verification Suites

```bash
# Terminal 1 & 2 (dev)
cd backend && npm run start:dev       # API :3001 · Swagger :3001/api/docs
cd frontend && npm run dev            # SPA :5173

# Verification suites
cd backend && npm run lint && npm test && npm run test:integration && npm run test:e2e
cd ../frontend && npm run lint && npm run build
cd .. && node scripts/run-e2e.mjs
```

---

## Security, Deployment & Documentation

- **Security Controls ([SECURITY.md](SECURITY.md)):** Argon2id passwords; SHA-256 rotating `HttpOnly` cookies with reuse family revocation; `tokenVersion` immediate revocation of unexpired access JWTs on `logout-all` and password change (HTTP & Socket.IO); `CsrfOriginGuard`; bounded `TRUST_PROXY` (`1` hop behind Nginx, blind `true` rejected); non-placeholder production secret validation; production `COOKIE_SECURE=true` and `SWAGGER_ENABLED=false` defaults (with localhost `127.0.0.1:8080` test override in [docker-compose.prod.local.yml](docker-compose.prod.local.yml)); and Dependabot updates ([.github/dependabot.yml](.github/dependabot.yml)).
- **Production Stack & Limitations:** Multi-stage non-root Docker Compose builds, `migrator`, internal Postgres/Redis isolation (`0` host ports), `/api/docs -> 404`, no auto-seeded demo users (`401`), live WebSocket Yjs persistence, and container restart recovery are verified on clean Linux GitHub Actions runners ([ci.yml](.github/workflows/ci.yml)). Known open items: upstream advisories `TD-002` (CLI-only `prisma -> effect`) and `TD-006` (Node-only `socket.io-client -> ws`, unused by browsers), single-instance in-memory collaboration scope ([`TD-005`](docs/engineering/TECHNICAL_DEBT.md)), and deferred `F-16` file attachments / inline Yjs selection comments.

### Repository Documentation

- **Core Specs & Audit Logs:** [ARCHITECTURE.md](ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [TEST_REPORT.md](TEST_REPORT.md) · [FAILURE_LOG.md](FAILURE_LOG.md) · [CHANGELOG.md](CHANGELOG.md)
- **Engineering Details (`docs/engineering/`):** [API_REFERENCE.md](docs/engineering/API_REFERENCE.md) · [DATABASE_DESIGN.md](docs/engineering/DATABASE_DESIGN.md) · [BENCHMARKS.md](docs/engineering/BENCHMARKS.md) · [PERFORMANCE_REPORT.md](docs/engineering/PERFORMANCE_REPORT.md) · [TECHNICAL_DEBT.md](docs/engineering/TECHNICAL_DEBT.md) · [FEATURE_MATRIX.md](docs/engineering/FEATURE_MATRIX.md)
- **Acceptance & Reviews (`docs/reports/`):** [FINAL_REPORT.md](docs/reports/FINAL_REPORT.md) · [FINAL_CODE_REVIEW.md](docs/reports/FINAL_CODE_REVIEW.md) · [UI_REVIEW.md](docs/reports/UI_REVIEW.md) · [Phase 1–5 Acceptance Reports](docs/reports/PHASE_5_ACCEPTANCE_REPORT.md)
- **Process & Study Guides (`docs/process/`):** [ROADMAP.md](docs/process/ROADMAP.md) · [PROJECT_STATUS.md](docs/process/PROJECT_STATUS.md) · [INTERVIEW_PREPARATION.md](docs/process/INTERVIEW_PREPARATION.md) · [CODEBASE_TOUR.md](docs/process/CODEBASE_TOUR.md)

## License

Licensed under the [MIT License](LICENSE).
