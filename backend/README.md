# SyncSpace Backend

NestJS 11 API server and stateful Socket.IO CRDT collaboration engine for **SyncSpace**.

## Core Modules (`src/`)

- **Auth & Sessions (`auth/`, `users/`):** Argon2id password hashing, in-memory `15m` access JWTs with `tokenVersion` revocation (`logout-all` and password change), SHA-256 rotating `HttpOnly` refresh cookies with reuse family revocation, and `CsrfOriginGuard`.
- **Workspaces & Access (`workspaces/`, `invitations/`):** Atomic multi-tenant workspace provisioning, live PostgreSQL `workspace_members` RBAC guards (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`), conditional ownership transfer, and email-bound SHA-256 invitations.
- **Documents & Yjs CRDT (`documents/`, `collaboration/`):** Nested workspace document tree, pre-connect Socket.IO JWT/Origin auth middleware, bounded `2 ms / 64`-update micro-batch group commits (`previewDoc` staging + single-SQL JOIN RBAC), debounced snapshot compaction (`FOR UPDATE`), Redis `90 s` TTL presence, and generation-isolated snapshot restoration.
- **Productivity & Search (`boards/`, `comments/`, `notifications/`, `search/`, `activity/`):** Concurrency-safe Kanban boards (`FOR UPDATE` ascending column locks + `expectedVersion` `409 Conflict`), validated `@[Name](uuid)` comments, idempotent `dedupeKey` notifications, activity audit logs, and stored `search_vector` GIN + conditional `pg_trgm` workspace search.

## Requirements & Commands

- **Node.js:** `^20.19.0 || ^22.12.0 || >=24.0.0`
- **Database:** PostgreSQL 16 + Redis 7 (`docker compose up -d postgres redis` from repo root)

```bash
npm ci
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts

npm run start:dev          # Local dev API (:3001) & Swagger UI (/api/docs)
npm run lint               # Oxlint type-aware static check
npm run build              # Compile dist/ via nest build
npm test                   # Jest unit suites
npm run test:integration   # Live PostgreSQL + Redis integration suites (syncspace_test)
npm run test:e2e           # HTTP E2E health test
```

See [API_REFERENCE.md](../docs/engineering/API_REFERENCE.md), [ARCHITECTURE.md](../ARCHITECTURE.md), and [SECURITY.md](../SECURITY.md) for full contracts and security controls.
