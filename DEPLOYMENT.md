# SyncSpace — Deployment & Local Setup Guide

## Prerequisites

- Node.js `>= 20` (developed on `v24.8.0`)
- npm `>= 10` (developed on `11.6.0`)
- Docker Desktop & Docker Compose v2+
- Git

## Environment Configuration

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Replace placeholder passwords and JWT secrets in `.env` with strong local development secrets.

## Infrastructure (PostgreSQL & Redis via Docker)

```bash
docker compose up -d postgres redis
```

_Detailed backend/frontend install, Prisma migration, dev server, build, test, and production Docker instructions will be finalized as `docker-compose.yml`, `backend/`, and `frontend/` are created._
