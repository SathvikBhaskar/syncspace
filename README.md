# SyncSpace — Real-Time Collaborative Workspace

SyncSpace is a full-stack multi-tenant team workspace combining **simultaneous CRDT rich-text document editing**, **concurrency-safe Kanban boards**, **live presence**, **threaded discussions with validated `@mentions`**, **persistent real-time notifications**, and **PostgreSQL full-text search**. Built as a portfolio engineering project focused on durability, live authorization, concurrency safety, and measured performance rather than UI scaffolding.

> **Suggested GitHub Metadata:** Repository `syncspace` · Description: *"Real-time collaborative workspace with CRDT synchronization, durable group commits, transactional task management, and indexed PostgreSQL search."* · Topics: `typescript`, `react`, `nestjs`, `postgresql`, `redis`, `websocket`, `yjs`, `crdt`, `collaboration`, `kanban`, `full-stack`, `docker`

![SyncSpace Workspace Dashboard](docs/assets/workspace-dashboard.png)

<details>
<summary>More application screenshots (Collaborative Editor, Kanban Board, Task Drawer, Global Search, Landing, Mobile)</summary>

| Collaborative Editor & Sync Status | Kanban Board (`@dnd-kit` + Row Locks) |
| :---: | :---: |
| ![Collaborative Editor](docs/assets/collaborative-editor.png) | ![Kanban Board](docs/assets/kanban-board.png) |

| Task Detail Drawer & `@mentions` | Global Command Search (`Ctrl/Cmd+K`) |
| :---: | :---: |
| ![Task Detail Drawer](docs/assets/task-details.png) | ![Command Search](docs/assets/command-search.png) |

| Public Landing Page (`102.49 KiB` gzip) | Responsive Mobile View (`390x844`) |
| :---: | :---: |
| ![Landing Page](docs/assets/landing.png) | ![Mobile Workspace](docs/assets/mobile-workspace.png) |

A genuine `23.6 s` multi-user Playwright walkthrough recording is available at [`docs/assets/demo-walkthrough.webm`](docs/assets/demo-walkthrough.webm) and can be reproduced anytime via `node scripts/record-demo.mjs`.

</details>

---

## Core Features

- **Authentication & Multi-Tenant Workspaces:** Argon2id password hashing, in-memory `15m` access JWTs, SHA-256 rotating `HttpOnly` refresh cookies with family reuse revocation, Web Locks + `BroadcastChannel` multi-tab coordination, CSRF origin guard (`X-Requested-With`), email-bound SHA-256 invitations, and live PostgreSQL workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
- **Simultaneous Collaborative Editing:** Tiptap v3 + Yjs binary delta synchronization over authenticated Socket.IO (`/collaboration`), live Awareness collaborator carets, Redis TTL presence hashes (`90 s`), bounded `2 ms / 64`-update PostgreSQL group commits, debounced 50-update snapshot compaction, offline reconnect state-vector recovery, and generation-bumped document version restoration.
- **Productivity & Team Workflows:** Multi-column Kanban boards (`@dnd-kit` drag-and-drop + keyboard move), sorted `board_columns FOR UPDATE` locking, optimistic `Task.version` (`409 Conflict` detection), safe non-empty column deletion, real-time `board:event` and `user:<id>` notification push, threaded comments with `@[Name](uuid)` workspace validation, workspace activity logs, and staged PostgreSQL search (`Ctrl/Cmd+K`).

## Architecture Overview

![SyncSpace System Architecture](docs/assets/architecture.svg)

### Library Functionality vs. Custom Application Engineering

| Concern | Third-Party Library Role | Custom SyncSpace Engineering |
| :--- | :--- | :--- |
| **Conflict Resolution & Editor** | `yjs` computes CRDT merges & state vectors; `@tiptap/react` renders ProseMirror documents and cursors | Pre-connect Socket.IO JWT/Origin auth middleware, bounded `2 ms / 64` micro-batch group commits, isolated `previewDoc` staging, debounced compaction (`FOR UPDATE`), and generation-bumped version restoration (`DocumentRoomManager`, `DocumentPersistenceService`) |
| **Transport & Cache** | `socket.io` manages framing & reconnect backoff; `ioredis` connects to Redis 7 | Live PostgreSQL membership & archive revalidation inside commits, instant RBAC/session revocation push (`CollaborationEventsService`), and `90 s` TTL Redis presence hashes (`PresenceService`) |
| **Database & Search** | `prisma` 7 & `pg` execute queries & transactions | Sorted column `FOR UPDATE` locking + midpoint `1024` rebalancing (`BoardsService`), `dedupeKey` transactional notifications (`NotificationsService`), generated `search_vector` GIN + staged InitPlan/trigram SQL (`SearchService`) |
| **UI & Drag/Drop** | `@dnd-kit/*` handles pointer/keyboard drag events; `react-router-dom` routes views | Optimistic conflict rollback, Web Locks multi-tab refresh sync (`api.ts`), `ChunkErrorBoundary` lazy routes, `useFocusTrap` modal restoration (`data-autofocus`), and `0px` horizontal overflow (`360px`–`1920px`) |

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8 (Rolldown), Tailwind CSS v4, Lucide Icons, Tiptap v3, Yjs, `@dnd-kit`, Socket.IO Client
- **Backend:** Node.js (`^20.19.0 || ^22.12.0 || >=24.0.0`, verified on `v24.8.0`), NestJS 11, Socket.IO, Prisma 7 (`@prisma/adapter-pg`), Argon2id, Swagger/OpenAPI (dev-enabled, disabled in prod by default)
- **Data & Cache:** PostgreSQL 16 (`search_vector` GIN + `pg_trgm`), Redis 7
- **Testing & Delivery:** Jest, Supertest, Playwright, Docker (multi-stage non-root), Nginx reverse proxy, GitHub Actions

---

## Verified Performance Improvements

> Measured locally on Windows 11 (`AMD Ryzen 5 5600H`, `15.34 GB RAM`, `Node v24.8.0`, local Docker PostgreSQL `16-alpine` & Redis `7-alpine`, compiled `NODE_ENV=production` backend). Numbers reflect genuine reproduced workloads, not WAN/cloud production SLAs ([BENCHMARKS.md](BENCHMARKS.md), [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md)).

| Workload / Metric | Pre-Opt Baseline | Optimized Result | Change | Conditions & Honest Caveats |
| :--- | :---: | :---: | :---: | :--- |
| **DB transactions (5-tier collab suite)** | `239` | **`23`** | **-90.4%** | `2 ms / 64` micro-batch group commits |
| **Sustained `10` editors x `10/s` (`400` edits)** | `642.22 ms` p50 | **`38.59 ms` p50** | **-94.0%** | Client loopback median; `100%` converged |
| **Repeated `50`-editor client loopback (`3` reps)** | `786.65 ms` p50 | **`258.20 ms` p50** | **-67.2%** | Single sweep `111.08 ms`; server ack `364.13 -> 33.63 ms`. Repeated client p50 exceeds the original `< 100 ms` target under single-host loopback; `2`-editor window adds `+18.58 ms` vs sequential (`10.88 -> 29.46 ms`) |
| **Search @ `1,500` items (exact Phase 3 script)** | `155.17 ms` p50 | **`41.20 ms` p50** | **-73.4%** | `10/10` immediate post-Yjs hits (`30.50 ms` p50); sparse `200`-item typo fallback trades `+10.06 ms` |
| **Search @ `5,000` items (controlled corpus)** | `105.84 ms` p50 | **`46.81 ms` p50** | **-55.8%** | Generated `search_vector` GIN + deferred `ts_headline` |
| **Initial `/login` JS payload (gzip)** | `318.98 KiB` | **`99.90 KiB`** | **-68.7%** | `/` landing renders at **`102.49 KiB` gzip** (`< 150 kB` target; zero Tiptap/Yjs/dnd-kit/WS) |
| **Initial `/workspaces/:id` JS payload (gzip)** | `318.98 KiB` | **`126.78 KiB`** | **-60.3%** | Total split assets across all 48 chunks: `348.53 KiB` gzip (`1,091.40 KiB` raw) |

---

## Local Installation & Demonstration Setup

### Prerequisites
- Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` (verified on `v24.8.0`), npm, and Docker Desktop / Docker Engine

### 1. Start Infrastructure & Install Dependencies

```bash
docker compose up -d postgres redis

cp .env.example .env
cp backend/.env.example backend/.env

cd backend
npm ci
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run build
cd ..

cd frontend
npm ci
npm run build
cd ..
```

### 2. Seed Reproducible Demonstration Data (Optional Local Demo)

```bash
node scripts/seed-demo.mjs
```

Creates/verifies the **`Product Engineering Team`** workspace (`product-engineering-demo`) with 5 formatted Yjs documents, 2 version snapshots, the `Q4 Platform Delivery` board (`8` tasks), threaded `@mention` comments, notifications, and 4 local fictional demo accounts (`owner@syncspace.demo`, `admin@syncspace.demo`, `editor@syncspace.demo`, `viewer@syncspace.demo` · password: `SyncSpaceDemo1!`). Kept strictly separate from production startup.

### 3. Run Development Servers

```bash
# Terminal 1 — NestJS API & Socket.IO (:3001)
cd backend && npm run start:dev

# Terminal 2 — React Vite Dev Server (:5173)
cd frontend && npm run dev
```

Open `http://localhost:5173` (API docs at `http://localhost:3001/api/docs`).

---

## Testing, Benchmarks & Proxy Verification

```bash
# Backend static checks, unit tests, live Postgres+Redis integration, and health E2E
cd backend
npm run lint
npm run build
npm test
npm run test:integration
npm run test:e2e

# Frontend lint, type-check, and Playwright multi-browser E2E suite (runs 11 E2E specs)
cd ../frontend && npm run lint && npm run build
cd .. && node scripts/run-e2e.mjs

# Reproducible performance benchmarks & frontend profiler
node scripts/profile-collab.mjs
node scripts/benchmark-phase4-collab.mjs
node scripts/profile-search.mjs
node scripts/benchmark-phase4-search.mjs
node scripts/profile-frontend.mjs

# Production-like Nginx reverse-proxy smoke test (local HTTP simulation)
node scripts/smoke-docker.mjs --local-nginx

# Full multi-container isolated verification stack (hosts with direct Docker Hub CA trust; use docker-compose.prod.local.yml only on plain HTTP localhost)
docker compose -p syncspace-prod-verify -f docker-compose.prod.yml -f docker-compose.prod.local.yml up -d --build
```

Latest verified test and benchmark logs are maintained in [`TEST_REPORT.md`](TEST_REPORT.md) and [`BENCHMARKS.md`](BENCHMARKS.md).

---

## Security & Known Limitations

- **Security Architecture ([SECURITY.md](SECURITY.md), [FINAL_CODE_REVIEW.md](FINAL_CODE_REVIEW.md)):** Passwords use Argon2id; refresh tokens store SHA-256 hashes with atomic rotation and reuse family revocation; keeping the short-lived access JWT in JS memory reduces persistent token exposure compared to `localStorage` (without eliminating active-session XSS risk), paired with `HttpOnly` refresh cookies + `CsrfOriginGuard` (`X-Requested-With: SyncSpace`); workspace authorization and WebSocket commits query PostgreSQL live; repository history scanned cleanly across all commits (`0` leaked keys/credentials or machine paths). Production `docker-compose.prod.yml` defaults `COOKIE_SECURE=true` and `SWAGGER_ENABLED=false` (use `docker-compose.prod.local.yml` strictly for unencrypted `http://localhost:8080` smoke checks).
- **Open Upstream Advisories:** `backend` (`npm audit --omit=dev`: `3 high` CLI-only `prisma -> effect` `TD-002`, excluded from runtime `runner` image) and `frontend` (`3 high` optional Node `socket.io-client -> ws` `TD-006`, browser uses native `WebSocket`). No `npm audit fix --force` downgrades applied.
- **Single-Instance Collaboration Boundary (`P4-16` / `TD-005`):** `DocumentRoomManager` maintains authoritative `Y.Doc` rooms in single-process memory; running multiple backend replicas requires adding sticky document-affinity routing or Redis Streams + `@socket.io/redis-adapter`.
- **Full Docker Deployment Unverified (`ISS-010` / `TD-009`):** `docker-compose.prod.yml` and `docker-compose.prod.local.yml` validate cleanly and `smoke-docker.mjs --local-nginx` verifies Nginx/SPA/API/WS parity on `:8080`, **however full Docker deployment is unverified** until the complete production stack (`node:22-alpine` / `nginxinc/nginx-unprivileged:1.27-alpine`) builds and runs end-to-end without the local Docker Desktop TLS proxy error (`x509`). Multi-stage builds are defined in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) for clean Linux CI execution once published.
- **Remote CI & Deferred Features:** `.github/workflows/ci.yml` is verified locally; remote GitHub Actions execution is pending authorized repository push. File attachments (`F-16`) and Yjs selection-anchored inline comments remain deferred.

---

## Project Structure & Documentation

```text
syncspace/
├── backend/                 # NestJS 11 modules, Prisma 7 schema/migrations, Dockerfile, Jest unit & integration tests
├── frontend/                # React 19 + Vite 8 + Tiptap/Yjs + dnd-kit SPA, Nginx Dockerfile, Playwright E2E
├── scripts/                 # seed-demo.mjs, run-e2e.mjs, benchmarks, profilers, smoke-docker.mjs, screenshot/video scripts
├── docs/assets/             # Genuine UI screenshots, architecture.svg, demo-walkthrough.webm
├── DECISIONS/               # Architecture Decision Records (ADR-001 through ADR-019)
├── docker-compose.yml       # Local Postgres 16 + Redis 7 services
└── docker-compose.prod.yml  # Isolated multi-stage non-root Nginx + Backend + Migrator + internal PG/Redis stack
```

- **Engineering Docs:** [ROADMAP](ROADMAP.md) · [ARCHITECTURE](ARCHITECTURE.md) · [DATABASE_DESIGN](DATABASE_DESIGN.md) · [API_REFERENCE](API_REFERENCE.md) · [SECURITY](SECURITY.md) · [FINAL_CODE_REVIEW](FINAL_CODE_REVIEW.md) · [UI_REVIEW](UI_REVIEW.md) · [TEST_REPORT](TEST_REPORT.md) · [BENCHMARKS](BENCHMARKS.md) · [PERFORMANCE_REPORT](PERFORMANCE_REPORT.md) · [DEPLOYMENT](DEPLOYMENT.md) · [FAILURE_LOG](FAILURE_LOG.md) · [TECHNICAL_DEBT](TECHNICAL_DEBT.md) · [CHANGELOG](CHANGELOG.md)
- **Interview & Portfolio Docs:** [LEARNING_LOG](LEARNING_LOG.md) · [INTERVIEW_PREPARATION](INTERVIEW_PREPARATION.md) · [CODEBASE_TOUR](CODEBASE_TOUR.md) · [LEARNING_PLAN](LEARNING_PLAN.md) · [RESUME_CONTENT](RESUME_CONTENT.md) · [PORTFOLIO_CONTENT](PORTFOLIO_CONTENT.md) · [FINAL_REPORT](FINAL_REPORT.md)

## License

License selection is pending project owner approval (**MIT License recommended**; all direct runtime dependencies in backend and frontend use permissive `MIT`, `Apache-2.0`, `BSD-2-Clause`, or `ISC` licenses).
