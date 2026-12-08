# SyncSpace — Failure Log

Permanent, append-only record of meaningful bugs, failed tests, unexpected behaviors, and unsuccessful technical approaches encountered during development.

---

## ISS-001 — Jest Unit Test Failure with NestJS 12 ESM-Only Core & CJS Ecosystem Packages on Node 24.8.0

- **Issue ID:** ISS-001
- **Related Task ID:** P1-03
- **Date Identified:** 2026-12-08
- **Expected Behavior:** `npm test` executes Jest unit tests cleanly against NestJS controllers and modules.
- **Actual Behavior:** Running `jest` with `--experimental-vm-modules` failed at test startup when `@nestjs/throttler` (published as CommonJS) executed `require("@nestjs/common")`, which in NestJS 12 is published as ESM-only (`"type": "module"`).
- **Error Messages / Sanitized Logs:**
  ```
  Must use import to load ES Module: .../node_modules/@nestjs/common/index.js
  The file contains ESM syntax (import/export) that could not be executed as CommonJS...
  Use Node v24.9+ where Jest supports require(esm) natively
  at Object.<anonymous> (../node_modules/@nestjs/throttler/src/throttler.decorator.ts:1:1)
  ```
- **Steps to Reproduce:**
  1. Scaffold backend with `@nestjs/cli@12` (`"type": "module"`).
  2. Install `@nestjs/throttler@^6.8.0` and `jest@^30.5.2` on Node `v24.8.0`.
  3. Run `node --experimental-vm-modules ./node_modules/jest/bin/jest.js` on a spec file importing `@nestjs/throttler`.
- **Initial Hypotheses:**
  1. `jest-runtime` blocks `require(esm)` on Node `<24.9` even though Node `v24.8.0` supports `require(esm)` natively (`node -e "import('./dist/app.module.js')"` succeeded).
  2. NestJS 12 switched `@nestjs/common` to ESM-only and defaults to Vitest, while ecosystem plugins like `@nestjs/throttler@6.8.0` still ship CommonJS.
- **Investigation Performed:** Inspected `node_modules/@nestjs/common/package.json` (`"type": "module"`), `node_modules/@nestjs/throttler/package.json` (CJS `dist/index.js`), and `node_modules/jest-runtime/build/index.js` (`createRequireEsmError`). Verified direct Node execution succeeded while Jest VM module loader rejected CJS-to-ESM `require()`.
- **Root Cause:** Mixed module format across NestJS 12 (`@nestjs/common` ESM-only) and `@nestjs/throttler` (CommonJS) combined with Jest 30 requiring Node `>=24.9` for native `require(esm)` inside `jest-runtime`.
- **Alternative Solutions Considered:**
  1. Switch backend unit/integration testing from Jest to Vitest (rejected because Jest is specified in the mandatory tech stack and keeping Jest avoids deviating from stack rules).
  2. Upgrade host Node.js to 24.9+ (unnecessary external system change for an environment-agnostic repo).
  3. Standardize backend on NestJS 11 (`@nestjs/common@11`, `@nestjs/core@11`, etc.) with CommonJS compilation and Prisma 7 `moduleFormat = "cjs"`.
- **Fix Implemented:** Standardized backend on NestJS 11 CommonJS (`@nestjs/common@^11.2.12`, `@nestjs/core@^11.2.12`, etc.), removed `"type": "module"`, set `"module": "commonjs"` in `tsconfig.json`, and configured Prisma `moduleFormat = "cjs"`.
- **Verification Results:** `oxlint --type-aware src/ test/` passed (0 warnings, 0 errors), `nest build` compiled cleanly, `jest` passed (`3/3` unit tests in `health.controller.spec.ts`), and `jest --config ./test/jest-e2e.config.ts` passed (`1/1` e2e test in `test/app.e2e-spec.ts`).
- **Regression Tests Added:** `src/health/health.controller.spec.ts` and `test/app.e2e-spec.ts` executed via Jest.
- **Current Resolution Status:** RESOLVED
- **Lessons Learned:** Always verify ecosystem module format alignment (`@nestjs/*` + ORM client + test runner) before locking major framework versions; NestJS 12's ESM shift breaks CJS plugins under Jest on Node `<24.9`.

---

## ISS-002 — Expired Invitation Status Rolled Back Inside Acceptance Transaction

- **Issue ID:** ISS-002
- **Related Task ID:** P1-06 / Step 6
- **Date Identified:** 2026-12-08
- **Expected Behavior:** Attempting to accept an expired `PENDING` invitation rejects with `400 Bad Request` and persists `status = EXPIRED` in PostgreSQL.
- **Actual Behavior:** Live integration test `workspaces-rbac-invitations.integration.spec.ts` caught that `status` remained `PENDING` in PostgreSQL after `400 Bad Request`.
- **Error Messages / Sanitized Logs:**
  ```
  expect(received).toBe(expected)
  Expected: "EXPIRED"
  Received: "PENDING"
  ```
- **Steps to Reproduce:** Create invitation, backdate `expires_at`, call `POST /api/v1/invitations/accept`, inspect `workspace_invitations.status`.
- **Initial Hypotheses:** Updating `status = EXPIRED` inside `prisma.$transaction(...)` and then throwing `BadRequestException` caused Prisma to roll back the status update along with the transaction.
- **Investigation Performed:** Reviewed `InvitationsService.acceptInvitation` transaction control flow; confirmed throwing an exception inside `prisma.$transaction` issues `ROLLBACK`.
- **Root Cause:** Side-effect persistence (`EXPIRED` status update) was executed inside the same `$transaction` that intentionally threw `BadRequestException` to abort acceptance.
- **Alternative Solutions Considered:** Returning an outcome discriminator from `$transaction`, persisting `EXPIRED` outside `$transaction`, then throwing `BadRequestException`.
- **Fix Implemented:** Returned `{ outcome: 'expired', invitationId, wasPending }` from `$transaction`, updated status to `EXPIRED` outside `$transaction`, and threw `BadRequestException`.
- **Verification Results:** Re-ran `npm run lint`, `npm run build`, `npm test` (6 suites, 24/24 passed), and `npm run test:integration` (3 suites, 10/10 passed against live PostgreSQL + Redis).
- **Regression Tests Added:** `test/workspaces-rbac-invitations.integration.spec.ts` asserts `expiredRecord.status === 'EXPIRED'` against live PostgreSQL.
- **Current Resolution Status:** RESOLVED
- **Lessons Learned:** Never perform persistent audit/state-transition writes inside a Prisma transaction that intentionally throws to reject a request; return a result object and commit the rejection state cleanly outside the aborted transaction.
