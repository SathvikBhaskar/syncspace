# SyncSpace — Changelog

All notable changes to this project will be documented in this file using [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Initialized dedicated `syncspace` repository with `.gitignore`, `.env.example`, and engineering documentation framework.
- Added Architecture Decision Records (`DECISIONS/ADR-001` through `ADR-005`) and `DATABASE_DESIGN.md`.
- Created `docker-compose.yml` for PostgreSQL 16 and Redis 7 with healthchecks.
- Scaffolded NestJS 11 backend (`backend/`) with Prisma 7 schema, Redis module, Swagger (`/api/docs`), Helmet, CORS, rate limiting, environment validation, `/api/v1/health` endpoint, and Jest unit/e2e test configs.
- Scaffolded React 19 + TypeScript + Vite 8 + Tailwind CSS v4 frontend (`frontend/`) with dark/light theme toggle and backend health status view.
