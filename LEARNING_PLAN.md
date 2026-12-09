# SyncSpace — 7-Day Mastery & Interview Study Plan (`P5-13`)

Use this daily schedule together with `CODEBASE_TOUR.md`, `LEARNING_LOG.md`, and `INTERVIEW_PREPARATION.md` so you can independently explain, trace, and defend every engineering choice in SyncSpace.

## Day 1 — Complete Architecture, React Shell & NestJS Modular Monolith
- **Goal:** Map request/WebSocket lifecycles end-to-end across `frontend/` and `backend/`.
- **Read:** `ARCHITECTURE.md`, `docs/assets/architecture.svg`, `backend/src/app.module.ts`, `backend/src/main.ts`, `frontend/src/App.tsx`, `frontend/src/components/AppShell.tsx`.
- **Self-Check Questions:** Why choose a modular NestJS monolith over microservices (`ADR-002`/`P4-16`)? How do `App.tsx` lazy chunks + `ChunkErrorBoundary` cut `/login` initial JS gzip by `68.7%`? Why are `ValidationPipe`, `AllExceptionsFilter`, and `RequestIdMiddleware` global?

## Day 2 — PostgreSQL, Prisma 7 Schema, Migrations & ACID Transactions
- **Goal:** Understand normalized schemas, multi-tenant foreign keys, and transaction boundaries.
- **Read:** `DATABASE_DESIGN.md`, `backend/prisma/schema.prisma`, `backend/prisma/migrations/*`, `backend/src/prisma/prisma.service.ts`.
- **Self-Check Questions:** Why keep access control (`workspace_members`) live in PostgreSQL instead of trusting JWT claims alone? How does `ISS-002` prove that throwing *inside* `prisma.$transaction` rolls back side-effect updates? Why does Prisma 7 use `moduleFormat = "cjs"` and `searchVector Unsupported("tsvector")`?

## Day 3 — Authentication, JWTs, Refresh Token Families, CSRF & RBAC
- **Goal:** Explain zero-localStorage session management, multi-tab locks, and live permission enforcement.
- **Read:** `SECURITY.md`, `backend/src/auth/auth.service.ts`, `backend/src/workspaces/permissions.ts`, `backend/src/workspaces/workspaces.service.ts`, `frontend/src/lib/api.ts`.
- **Self-Check Questions:** Why keep access tokens in memory and refresh tokens in `HttpOnly` cookies? How does `navigator.locks` + `BroadcastChannel` stop two expired tabs from triggering false token-reuse revocation? How did conditional `updateMany` fix `ISS-003`?

## Day 4 — WebSockets, Yjs CRDTs, Awareness & Offline Recovery
- **Goal:** Distinguish CRDT internals from SyncSpace's custom WebSocket/room lifecycle code.
- **Read:** `LEARNING_LOG.md` (§5–§10), `ADR-003`–`ADR-009`, `backend/src/collaboration/collaboration.gateway.ts`, `frontend/src/lib/yjs-socket-provider.ts`.
- **Self-Check Questions:** How do state vectors avoid sending full documents on join/reconnect? Why did `afterInit` `server.use(...)` fix `ISS-004`? Why did `hasLocalUnsyncedEdits` fix `ISS-006` (`Saving...` stuck state)? How does Redis presence differ from Postgres document persistence?

## Day 5 — Micro-Batching, Group Commits, Compaction & Version Restoration
- **Goal:** Defend your biggest Phase 2 -> Phase 4 performance story cleanly without hiding trade-offs.
- **Read:** `PERFORMANCE_REPORT.md`, `ADR-010`, `ADR-016`, `backend/src/collaboration/document-room.manager.ts`, `document-persistence.service.ts`.
- **Self-Check Questions:** What did `profile-collab.mjs` reveal as the real `50`-editor bottleneck? How does `previewDoc` keep one bad update from poisoning `room.doc`? Why does `restoreVersion` increment `documents.generation` instead of broadcasting an overwrite delta? Why accept `+18.58 ms` latency at 2 editors?

## Day 6 — Search Optimization (`EXPLAIN ANALYZE`, GIN) & Kanban Concurrency
- **Goal:** Explain two distinct database concurrency & indexing stories under load.
- **Read:** `ADR-011`, `ADR-013`, `ADR-015`, `ADR-017`, `backend/src/boards/boards.service.ts`, `backend/src/search/search.service.ts`, `backend/src/notifications/notifications.service.ts`.
- **Self-Check Questions:** Why use sorted `FOR UPDATE` column locks + `1024`-gapped positions instead of CRDTs for Kanban? Why use `ON CONFLICT DO NOTHING` (`dedupeKey`) instead of try/catch around `INSERT` (`25P02`)? How did `search_vector`, `(SELECT tsq FROM fts_query)` InitPlans, and deferred `ts_headline` cut 1,500-item search latency `-73.4%`?

## Day 7 — Docker, Security Hardening, Testing & Full Mock Interview
- **Goal:** Practice deploying, testing, and explaining real bugs & trade-offs out loud.
- **Read:** `DEPLOYMENT.md`, `FINAL_CODE_REVIEW.md`, `UI_REVIEW.md`, `FAILURE_LOG.md` (`ISS-001`–`ISS-010`), `INTERVIEW_PREPARATION.md`, `FINAL_REPORT.md`.
- **Practice:** Walk through your **2-minute pitch** cleanly, explain **`ISS-002`**, **`ISS-004`**, **`ISS-007`**, **`ISS-009`**, and **`ISS-010`** end-to-end, state your **`P4-16`** horizontal scaling path honestly, and run `node scripts/run-e2e.mjs` cleanly.
