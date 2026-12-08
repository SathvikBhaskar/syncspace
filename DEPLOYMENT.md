# SyncSpace — Deployment & Local Setup Guide

## Prerequisites

- Node.js `>= 20` (developed on `v24.8.0`)
- npm `>= 10` (developed on `11.6.0`)
- Docker Desktop & Docker Compose v2+
- Git

## Environment Configuration

1. Copy root and backend `.env.example` files:
   ```bash
   cp .env.example .env
   cp backend/.env.example backend/.env
   ```
2. Replace placeholder passwords and JWT secrets in `.env` and `backend/.env` with strong local development secrets (ensure `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are at least 32 characters).

## Infrastructure (PostgreSQL 16 & Redis 7 via Docker)

Ensure Docker Desktop is running, then start the backing services:

```bash
docker compose up -d postgres redis
docker compose ps
```

## Backend Setup & Commands

```bash
cd backend
npm install
npx prisma generate
npx prisma migrate dev --name init
npm run start:dev
```

- API base URL: `http://localhost:3000/api/v1`
- Health check: `GET http://localhost:3000/api/v1/health`
- Swagger / OpenAPI docs: `http://localhost:3000/api/docs`

### Backend Verification Commands

```bash
npm run lint
npm run build
npm test
npm run test:e2e
```

## Frontend Setup & Commands

```bash
cd frontend
npm install
npm run dev
```

- Frontend dev URL: `http://localhost:5173`

### Frontend Verification Commands

```bash
npm run lint
npm run build
```

## Troubleshooting

- **Docker daemon unreachable on Windows (`npipe:////./pipe/dockerDesktopLinuxEngine`):** Start Docker Desktop and wait until the Linux engine is running before executing `docker compose up -d`.
- **Prisma client missing after schema change:** Run `npx prisma generate` in `backend/`.
