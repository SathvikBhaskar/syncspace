# SyncSpace — Deployment & Local Setup Guide

## Prerequisites

- Node.js `>= 20` (developed and verified on `v24.8.0`)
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
npx prisma generate
npx prisma migrate deploy
npm run start:dev
```

- API base URL: `http://localhost:3001/api/v1`
- Health check: `GET http://localhost:3001/api/v1/health`
- Swagger / OpenAPI docs: `http://localhost:3001/api/docs`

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
```

## CI/CD

- GitHub Actions workflow is configured in `.github/workflows/ci.yml` (runs backend lint, build, Prisma generate/migrate, unit + live Postgres/Redis integration + e2e tests, frontend lint/build, and dependency audits).
- Because this repository is currently local-only (not pushed to GitHub), the workflow has been verified via local command equivalents rather than remote GitHub Actions runners.

## Troubleshooting

- **Docker daemon unreachable on Windows (`npipe:////./pipe/dockerDesktopLinuxEngine`):** Start Docker Desktop and wait until the Linux engine is ready.
- **Port already in use (`3000` or `6379`):** SyncSpace defaults to `PORT=3001` and `REDIS_PORT=6380` to avoid colliding with pre-existing host services.
- **Prisma client missing or stale:** Run `npx prisma generate` in `backend/`.
