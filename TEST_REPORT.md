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

## Known Coverage Gaps

- Phase 2–3 features (Yjs CRDT collaborative editing, WebSocket presence, Kanban board, comments, version restoration) are not yet implemented or tested.
- GitHub Actions workflow `.github/workflows/ci.yml` is configured and its local command equivalents passed, but it has not been executed remotely on GitHub because the repository has not been published.
