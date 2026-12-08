# SyncSpace — Test Report

> **Rule:** Never record a test as passed unless it was actually executed after the latest relevant change and observed passing.

## Test Strategy Categories

1. Unit Testing (`Jest` — backend services, guards, Yjs helpers)
2. Integration Testing (`Jest` + `Supertest` against real PostgreSQL & Redis)
3. End-to-End Testing (`Playwright` — multi-browser concurrent editing, Kanban, auth flows)
4. Authentication & Token Rotation Testing
5. Authorization & Workspace Isolation Testing
6. Concurrent Document Editing & CRDT Convergence Testing
7. WebSocket Reconnection & Duplicate Event Testing
8. Database Consistency & Transaction Testing
9. Input Validation Testing

---

## Executed Test Runs

| Test ID | Feature | Type | Expected Behavior | Actual Behavior | Status | Environment | Command |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TR-001 | HealthController (`health.controller.spec.ts`) | Unit | Returns `ok` when DB & Redis healthy; throws `503` when either is down | 3/3 specs passed | PASS | Windows / Node v24.8.0 / Jest 30.5.2 (mocked Prisma & Redis) | `npm test` (in `backend/`) |
| TR-002 | `/api/v1/health` (`test/app.e2e-spec.ts`) | Integration (Mocked Deps) | Returns `200` JSON `{ status: 'ok', services: { database: 'up', redis: 'up' } }` | 1/1 spec passed (198 ms) | PASS | Windows / Node v24.8.0 / Supertest + Jest (mocked Prisma & Redis) | `npm run test:e2e` (in `backend/`) |
| TR-003 | Backend lint & TypeScript build | Static Check | Zero oxlint errors and zero `tsc` errors | `oxlint --type-aware` 0 errors/0 warnings; `nest build` exited 0 | PASS | Windows / Node v24.8.0 | `npm run lint && npm run build` (in `backend/`) |
| TR-004 | Frontend lint & TypeScript/Vite build | Static Check | Zero oxlint errors and clean Vite bundle | `oxlint` 0 errors/0 warnings; `tsc -b && vite build` exited 0 | PASS | Windows / Node v24.8.0 | `npm run lint && npm run build` (in `frontend/`) |

## Known Coverage Gaps

- Real PostgreSQL & Redis integration for `GET /api/v1/health` is not yet tested against live containers because Docker Desktop (`com.docker.service`) is currently stopped on the host machine.
- Auth, RBAC, WebSocket, and Playwright E2E suites are pending implementation of their respective phases.
