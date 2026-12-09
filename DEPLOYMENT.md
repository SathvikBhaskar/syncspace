# SyncSpace — Deployment & Local Setup Guide

## Prerequisites

- Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` (matching declared `"engines"` in `backend/package.json` & `frontend/package.json`; developed and verified on `v24.8.0`, CI pinned on `22`)
- npm `>= 10` (developed on `11.6.0`)
- Docker Desktop & Docker Compose v2+
- Git

## Environment Configuration

1. Copy root and backend `.env.example` files:
   ```bash
   cp .env.example .env
   cp backend/.env.example backend/.env
   ```
2. Default local development ports (chosen to avoid conflicts with common host services on `3000` and `6379`):
   - PostgreSQL 16 (Docker): `5432` (`syncspace_dev` and `syncspace_test`)
   - Redis 7 (Docker): `6380` (mapped `6380:6379`)
   - NestJS Backend API: `3001`
   - Vite Frontend: `5173`
3. Replace placeholder passwords and JWT secrets in `.env` and `backend/.env` (`JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` must be at least 32 characters).

## Infrastructure Setup (PostgreSQL 16 & Redis 7 via Docker)

```bash
docker compose up -d postgres redis
docker compose ps
```

Create the dedicated integration/E2E test database once:
```bash
docker exec syncspace-postgres psql -U syncspace -d syncspace_dev -c "CREATE DATABASE syncspace_test;"
```

## Backend Setup & Commands

```bash
cd backend
npm ci
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run start:dev
```

- API base URL: `http://localhost:3001/api/v1`
- Health check: `GET http://localhost:3001/api/v1/health`
- Swagger / OpenAPI docs (development only by default; disabled when `NODE_ENV=production` unless `SWAGGER_ENABLED=true`): `http://localhost:3001/api/docs`

### Backend Build & Test Commands

```bash
cd backend
npm run lint
npm run build
npm test
npm run test:integration
npm run test:e2e
```

> Note: `npm run test:integration` targets `syncspace_test` and Redis DB `1` automatically (see `backend/test/test-db.helper.ts`) and will refuse to run against non-test databases.

## Frontend Setup & Commands

```bash
cd frontend
npm ci
npm run dev
```

- Frontend URL: `http://localhost:5173`

### Frontend Build & Playwright E2E Commands

```bash
cd frontend
npm run lint
npm run build

# Full-stack Playwright E2E (from repository root; boots backend on :3001 against syncspace_test + Vite on :5173)
cd ..
node scripts/run-e2e.mjs
```

## Benchmark Commands

```bash
# Phase 1 HTTP & RBAC latency baseline
node scripts/benchmark-phase1.mjs

# Phase 2 Socket.IO / Yjs collaboration & convergence benchmark (2–50 concurrent editors)
node scripts/benchmark-phase2.mjs

# Phase 3 Kanban concurrency, real-time board/notification latency, and PG search scaling benchmark
node scripts/benchmark-phase3.mjs

# Phase 4 collaboration profiling, micro-batch sweep/comparison, search EXPLAIN & API benchmarks, and frontend route payload profiler
node scripts/profile-collab.mjs
node scripts/benchmark-phase4-collab.mjs
node scripts/profile-search.mjs
node scripts/benchmark-phase4-search.mjs
node scripts/profile-frontend.mjs
```

## Production-Like Container & Nginx Proxy Verification (`docker-compose.prod.yml`)

`docker-compose.prod.yml` isolates PostgreSQL 16 and Redis 7 on `networks: [internal]` (`internal: true`, zero host-exposed database/cache ports), runs Prisma migrations inside a dedicated `migrator` stage (`npx prisma migrate deploy --config prisma7.config.ts`), runs NestJS strictly as non-root `USER node` with `COOKIE_SECURE=true` and `SWAGGER_ENABLED=false` by default, and serves the static React/Vite SPA + `/api/` + `/socket.io/` proxy through `nginxinc/nginx-unprivileged` on port `8080`. Verified end-to-end on clean Linux CI runners (`ubuntu-latest`, [`48267188033`](https://github.com/SathvikBhaskar/syncspace/actions/runs/48267188033/job/148175502454)), including multi-stage container builds, `migrator` exit `0`, zero published DB/Redis ports, non-root UIDs, `/api/docs -> 404`, no auto-seeded demo credentials (`401`), auth/refresh cookies, Kanban move, Socket.IO Yjs ACK, search freshness, container restart, and post-restart DB persistence. On local Windows hosts behind a Docker Desktop proxy (`ISS-010` / `TD-009`), use `--local-nginx` or run Compose against a host with Docker Hub CA trust.

```bash
# Validate Compose syntax (production defaults + localhost HTTP smoke override)
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml -f docker-compose.prod.local.yml config --quiet

# Boot full multi-container isolated verification stack over HTTPS/TLS defaults (hosts with direct Docker Hub CA trust)
docker compose -p syncspace-prod-verify -f docker-compose.prod.yml up -d --build

# Or use the explicit localhost-only HTTP override for unencrypted http://localhost:8080 smoke verification
docker compose -p syncspace-prod-verify -f docker-compose.prod.yml -f docker-compose.prod.local.yml up -d --build
node scripts/smoke-docker.mjs
docker compose -p syncspace-prod-verify -f docker-compose.prod.yml down -v

# Local reverse-proxy + production Node bundle fallback (uses cached nginx:latest + syncspace_test)
node scripts/smoke-docker.mjs --local-nginx
```

> **Note (`COOKIE_SECURE` & `SWAGGER_ENABLED`):** `docker-compose.prod.yml` defaults `COOKIE_SECURE=true` (requiring HTTPS) and `SWAGGER_ENABLED=false`. Only `docker-compose.prod.local.yml` and `--local-nginx` explicitly set `COOKIE_SECURE=false` strictly for unencrypted `http://localhost:8080` smoke verification.

## Zero-Cost Deployment Evaluation (`P5-10`)

Evaluated strict `₹0` hosted deployment options against SyncSpace's concrete architectural requirements (always-on Node.js WebSocket server, single authoritative backend instance, persistent PostgreSQL 16 + custom `pg_trgm`/`tsvector` extensions, persistent Redis 7, TLS, and non-sleeping WebSockets):

| Component Requirement | Typical Zero-Cost PaaS Constraint | Assessment for SyncSpace |
| :--- | :--- | :--- |
| Long-lived Socket.IO `/collaboration` | Free serverless functions (Vercel/Netlify Functions, Cloudflare Workers) lack stateful single-node Socket.IO room loops; free hobby container tiers often sleep on idle (dropping active WebSocket editors + in-memory Yjs state) | **Incompatible with serverless / auto-sleep tiers** |
| Persistent PostgreSQL 16 + Redis 7 | Free managed Postgres/Redis plans enforce low connection limits, tight RAM (`256 MB` / `30 MB`), ephemeral storage/auto-deletion after `30–90` days, or require credit-card verification | **Unreliable for durable multi-user demos without card/paid tier** |
| Budget (`₹0`), No Card, No Tunneling | Explicitly excludes paid trials, domains, credit cards, or exposing a local developer machine directly via public tunnels | **Reproducible local Docker + CI verification is the honest `₹0` target** |

**Conclusion (`P5-10`):** Splitting SyncSpace across incompatible sleeping free tiers solely to put up an unstable URL degrades WebSocket collaboration and database durability. SyncSpace is delivered as a **verified local Docker / Node reproducible installation**, **`scripts/seed-demo.mjs`** demonstration dataset, genuine browser walkthrough recording ([`docs/assets/demo-walkthrough.webm`](docs/assets/demo-walkthrough.webm)), and GitHub Actions CI suite ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

## CI/CD

- GitHub Actions workflow in `.github/workflows/ci.yml` defines four jobs: `backend` (lint, build, Prisma 7 generate/migrate, unit, integration, e2e, `npm audit --omit=dev`), `frontend` (lint, typecheck/build, audit), `playwright-e2e` (full 11-test `node scripts/run-e2e.mjs` with PostgreSQL + Redis service containers), and `docker-build` (`docker compose` syntax check, full `docker-compose.prod.yml` + `docker-compose.prod.local.yml` `up -d --build`, `migrator` & non-root checks, and full `smoke-docker.mjs --compose-project syncspace-ci-prod` restart recovery).
- Verified live on GitHub Actions (`SyncSpace CI #4`, [`48267188033`](https://github.com/SathvikBhaskar/syncspace/actions/runs/48267188033)): all 4 jobs **PASSED** on `ubuntu-latest`.

## Troubleshooting

- **Docker daemon unreachable on Windows (`npipe:////./pipe/dockerDesktopLinuxEngine`):** Start Docker Desktop and wait until the Linux engine is ready.
- **`auth.docker.io` `x509: certificate signed by unknown authority` during image pulls (`ISS-010` / `TD-009`):** Ensure Docker Desktop's VM trusts your network/proxy root CA, run `docker compose -f docker-compose.prod.yml up --build` in CI (`ci.yml`), or verify the runtime reverse-proxy locally via `node scripts/smoke-docker.mjs --local-nginx`.
- **Port already in use (`3000` or `6379`):** SyncSpace defaults to `PORT=3001` and `REDIS_PORT=6380` to avoid colliding with pre-existing host services.
- **Prisma client missing or stale:** Run `npx prisma generate --config prisma7.config.ts` in `backend/`.
