# SyncSpace — Test Report

> **Rule:** Never record a test as passed unless it was actually executed after the latest relevant change and observed passing.

## Executed Test Runs (Phase 1)

| Test ID | Scope / Suite | Type | Expected Behavior | Actual Behavior | Status | Environment | Command |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TR-001 | Backend Unit Suites (`health`, `auth`, `users`, `workspaces/permissions`, `workspaces`, `invitations`) | Unit | All 6 suites pass (Argon2id, SHA-256 tokens, reuse detection, RBAC matrix, invitation rules) | 6/6 suites, 24/24 tests passed (5.023 s) | PASS | Windows / Node v24.8.0 / Jest 30.5.2 | `cd backend && npm test` |
| TR-002 | `test/infra.integration.spec.ts` | Live Integration | Real PostgreSQL (`syncspace_test`) & Redis (`6380` DB 1) health, 14 tables present, `503` on degraded dep | 4/4 tests passed | PASS | Docker Postgres 16 + Redis 7 | `cd backend && npm run test:integration` |
| TR-003 | `test/auth-users.integration.spec.ts` | Live Integration + Security | Register, duplicate `409`, anti-enum `401`, invalid/expired JWT `401`, CSRF `403`, refresh rotation & reuse family revocation, profile/mass-assignment `400`, password change revokes tokens, logout | 5/5 tests passed | PASS | Docker Postgres 16 + Redis 7 | `cd backend && npm run test:integration` |
| TR-004 | `test/workspaces-rbac-invitations.integration.spec.ts` | Live Integration + Security | Atomic workspace creation, isolation, invalid UUID `400`, full `OWNER/ADMIN/EDITOR/VIEWER` RBAC matrix, privilege escalation blocked, last-owner protection, immediate role-downgrade enforcement, ownership transfer, invitation create/list/revoke/accept/replay/expired/wrong-email | 1/1 comprehensive multi-step test passed | PASS | Docker Postgres 16 + Redis 7 | `cd backend && npm run test:integration` |
| TR-005 | `test/app.e2e-spec.ts` | Backend E2E (Mocked Deps) | `/api/v1/health` returns `200` | 1/1 test passed (263 ms) | PASS | Jest + Supertest | `cd backend && npm run test:e2e` |
| TR-006 | `frontend/e2e/phase1.spec.ts` | Full-Stack Playwright E2E | Register Owner -> create Alpha & Beta -> switch -> rename Alpha -> invite Viewer -> logout -> register Viewer -> accept invite -> verify VIEWER settings disabled -> reload session persistence -> logout | 1/1 test passed (3.7 s, total run 4.7 s) | PASS | Chromium 159 / Live Vite `:5173` / Live NestJS `:3001` / Postgres 16 + Redis 7 | `node scripts/run-e2e.mjs` |
| TR-007 | Backend Lint & Build | Static Check | 0 errors/warnings in `oxlint --type-aware`, clean `nest build` | 0 warnings, 0 errors (54 files); `nest build` exited 0 | PASS | Windows / Node v24.8.0 | `cd backend && npm run lint && npm run build` |
| TR-008 | Frontend Lint & Build | Static Check | Clean `oxlint`, `tsc -b`, and `vite build` | 0 errors (7 minor style warnings); `tsc -b && vite build` exited 0 (1.02 s) | PASS | Windows / Node v24.8.0 | `cd frontend && npm run lint && npm run build` |

## Executed Test Runs (Phase 2 Final Gate — 2026-12-08)

| Test ID | Scope / Suite | Type | Expected Behavior | Actual Behavior | Status | Environment | Command |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TR-009 | Backend Unit Suites (`permissions`, `presence`, `crdt-convergence`, `document-room.manager`, `documents`, `workspaces`, `invitations`, `users`, `health`, `auth`) | Unit + CRDT | All 10 suites pass including CRDT 3-client out-of-order/duplicate convergence, room backpressure/compaction, Redis presence, and doc hierarchy validation | 10/10 suites, 37/37 tests passed (`4.405 s`) | PASS | Windows / Node v24.8.0 / Jest | `cd backend && npm test` |
| TR-010 | `test/concurrency.integration.spec.ts` | Live Integration | Concurrent refresh rotation, invite acceptance race, and ownership transfer race handled atomically | Passed (`concurrency.integration.spec.ts` included in 5/5 integration run) | PASS | Docker Postgres 16 + Redis 7 | `cd backend && npm run test:integration` |
| TR-011 | `test/documents-collaboration.integration.spec.ts` | Live Integration + Security + Persistence | Hierarchy/cycle/archive/restore, WS Origin/JWT/workspace isolation/VIEWER enforcement, live downgrade to VIEWER & removal revocation, simultaneous Yjs edit convergence, reload persistence across room eviction, compaction (`>50` updates), `PERSISTENCE_FAILED` rollback/evict, generation-bumped version restoration | 5/5 integration suites (`infra`, `auth-users`, `workspaces-rbac-invitations`, `concurrency`, `documents-collaboration`), 17/17 tests passed (`14.663 s`) | PASS | Docker Postgres 16 + Redis 7 + Live Socket.IO | `cd backend && npm run test:integration` |
| TR-012 | `test/app.e2e-spec.ts` | Backend E2E (Mocked Deps) | `/api/v1/health` returns `200` | 1/1 test passed (`2.93 s` total, `456 ms` test) | PASS | Jest + Supertest | `cd backend && npm run test:e2e` |
| TR-013 | `frontend/e2e/phase1.spec.ts` + `frontend/e2e/phase2-collaboration.spec.ts` | Full-Stack Multi-User Playwright E2E | Phase 1 E2E (`1`) + Nested hierarchy/rename/move/archive/restore (`2`) + Simultaneous two-browser edits, live cursors/presence & reload persistence (`3`) + Offline buffering reconnect & live role downgrade to VIEWER (`4`) + Named version snapshot & synchronized restore across active editors (`5`) | 5/5 passed (`26.0 s`, Chromium / live `:5173` + `:3001` + Postgres 16 + Redis 7) | PASS | Chromium / Live Vite + NestJS | `node scripts/run-e2e.mjs` |
| TR-014 | Backend Lint & Build | Static Check | 0 errors/warnings in `oxlint --type-aware`, clean `nest build` | 0 warnings, 0 errors (75 files, `435 ms`); `nest build` exited 0 | PASS | Windows / Node v24.8.0 | `cd backend && npm run lint && npm run build` |
| TR-015 | Frontend Lint & Build | Static Check | Clean `oxlint`, `tsc -b`, and `vite build` | 0 warnings, 0 errors (40 files, `92 ms`); `tsc -b && vite build` exited 0 (`1.00 s`) | PASS | Windows / Node v24.8.0 | `cd frontend && npm run lint && npm run build` |

## Known Coverage Gaps

- Phase 3–4 features (Kanban boards/columns/cards, document/task comments & `@mentions`, notifications, global search) are not yet implemented or tested.
- True multi-instance Socket.IO horizontal scaling with `@socket.io/redis-adapter` is deferred (`TD-005`).
- GitHub Actions workflow `.github/workflows/ci.yml` is configured and its local command equivalents passed, but it has not been executed remotely on GitHub because the repository is local-only.
