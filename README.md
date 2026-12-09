# SyncSpace — Real-Time Collaborative Workspace

SyncSpace is a full-stack real-time collaborative workspace combining multi-user rich-text document editing, live user cursors and presence, role-based team workspaces, document version history, comments/notifications, and Kanban task management.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Tiptap v3, Yjs, Socket.IO Client
- **Backend:** Node.js, NestJS 11, Socket.IO (`/collaboration`), Prisma 7, Argon2id, Swagger/OpenAPI
- **Data & Cache:** PostgreSQL 16 (`5432`), Redis 7 (`6380`)
- **Testing & Infra:** Jest, Supertest, Playwright, Docker, Docker Compose, GitHub Actions

## Documentation Index

- [Project Roadmap](ROADMAP.md)
- [Architecture Overview](ARCHITECTURE.md)
- [Architecture Decision Records](DECISIONS/) (`ADR-001`–`ADR-019`)
- [Database Design](DATABASE_DESIGN.md)
- [API Reference](API_REFERENCE.md)
- [Security Controls](SECURITY.md)
- [Development Log](DEVELOPMENT_LOG.md)
- [Failure Log](FAILURE_LOG.md)
- [Feature Matrix](FEATURE_MATRIX.md)
- [Test Report](TEST_REPORT.md)
- [Benchmarks](BENCHMARKS.md)
- [Phase 4 Performance Report](PERFORMANCE_REPORT.md)
- [Deployment Guide](DEPLOYMENT.md)
- [Project Status](PROJECT_STATUS.md)
- [Phase 1 Acceptance Report](PHASE_1_ACCEPTANCE_REPORT.md)
- [Phase 2 Acceptance Report](PHASE_2_ACCEPTANCE_REPORT.md)
- [Phase 3 Acceptance Report](PHASE_3_ACCEPTANCE_REPORT.md)
- [Phase 4 Acceptance Report](PHASE_4_ACCEPTANCE_REPORT.md)

## Status

**Phase 1 — Foundation** (`P1-01`–`P1-06`), **Phase 2 — Real-Time Collaborative Editing** (`P2-01`–`P2-13`), **Phase 3 — Productivity Features** (`P3-01`–`P3-14`), and **Phase 4 — Performance Optimization, Reliability, Security & Hardening** (`P4-01`–`P4-16`, `P4-13` compose build locally blocked at Docker Hub TLS proxy `TD-009` with Nginx proxy runtime verified) are implemented & verified:
- Auth (Argon2id + rotating `HttpOnly` refresh cookies), multi-tenant workspaces & live PostgreSQL RBAC, team invitations
- Hierarchical workspace documents, Tiptap v3 + Yjs CRDT real-time editing over authenticated Socket.IO (`/collaboration`) with bounded micro-batched group commits (`-90.8%` server ack latency, `-90.4%` DB txs), live Awareness cursors + Redis presence, durable PostgreSQL update log + compaction, offline reconnect resync, live permission revocation, and version history/restoration
- Kanban task boards (`@dnd-kit` drag-and-drop + keyboard move, transactional column row locks, `version` `409 Conflict` handling, safe column deletion, real-time Socket.IO `board:event` sync), My Tasks, workspace overview dashboard, threaded document & task comments with workspace-validated `@mentions`, durable real-time notifications (`user:<id>`), activity history, and stored `search_vector` GIN PostgreSQL FTS + `pg_trgm` global search (`Ctrl/Cmd+K`, `-73.4%` latency at 1,500 items)
- Route-based frontend code splitting (`-68.9%` `/login` JS gzip), WCAG modal focus restoration (`useFocusTrap`), multi-stage non-root Docker + Nginx proxy config, and expanded GitHub Actions CI workflow
