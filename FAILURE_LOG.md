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

---

## ISS-003 — Concurrent Ownership Transfers Created Duplicate OWNER Members Under READ COMMITTED

- **Issue ID:** ISS-003
- **Related Task ID:** P1-06 / Phase 2 Step 0 Concurrency Audit
- **Date Identified:** 2026-12-08
- **Expected Behavior:** Sending two simultaneous `POST /api/v1/workspaces/:workspaceId/transfer-ownership` requests from the current owner allows at most one transfer (`200`), rejects the other, and leaves exactly one `OWNER` matching `workspaces.owner_id`.
- **Actual Behavior:** Both concurrent requests passed the initial `findUnique` check under PostgreSQL's default `READ COMMITTED` isolation before either committed, returning `200` for both and promoting two members to `OWNER`.
- **Error Messages / Sanitized Logs:**
  ```
  Expected length: 1
  Received length: 2
  at test/concurrency.integration.spec.ts:165:31
  ```
- **Steps to Reproduce:** Dispatch `Promise.all` with two `POST /workspaces/:id/transfer-ownership` requests targeting two different `ADMIN` members simultaneously.
- **Initial Hypotheses:** Plain `findUnique` + unconditional `update` does not serialize concurrent writers on the same workspace row under `READ COMMITTED`.
- **Investigation Performed:** Reviewed `WorkspacesService.transferOwnership` transaction logic; verified PostgreSQL re-evaluates `UPDATE ... WHERE owner_id = $currentOwnerId` after acquiring the row lock.
- **Root Cause:** Non-atomic read-then-write check (`findUnique` followed by unconditional `update`) allowed two concurrent transactions to both observe `role === OWNER` before either updated the row.
- **Alternative Solutions Considered:**
  1. `Serializable` isolation level (would require retry loops on `P2034` serialization errors).
  2. Atomic conditional `updateMany({ where: { id: workspaceId, ownerId: currentOwnerId } })` + `updateMany({ where: { workspaceId, userId: currentOwnerId, role: OWNER } })` inside `$transaction`.
- **Fix Implemented:** Replaced read-then-write with atomic conditional `updateMany` checks on `workspaces.ownerId` and `workspace_members.role = OWNER` inside `$transaction`, throwing `ForbiddenException` if `count !== 1`.
- **Verification Results:** `npm test -- src/workspaces/workspaces.service.spec.ts` (4/4 passed) and `npm run test:integration -- test/concurrency.integration.spec.ts` (3/3 passed).
- **Regression Tests Added:** `backend/test/concurrency.integration.spec.ts` ("preserves single OWNER invariant under concurrent transfer-ownership requests").
- **Current Resolution Status:** RESOLVED
- **Lessons Learned:** Under PostgreSQL `READ COMMITTED`, enforce state transitions with atomic conditional `UPDATE ... WHERE expected_state` predicates (checking affected row count) rather than `SELECT` + `UPDATE`.

---

## ISS-004 — Async Socket.IO `handleConnection` Race Condition Emitted `connect` Before Auth Completed

- **Issue ID:** ISS-004
- **Related Task ID:** P2-04 / P2-12
- **Date Identified:** 2026-12-08
- **Expected Behavior:** An authenticated client that connects and immediately emits `document:join` receives `document:sync-response` (or `FORBIDDEN` if unauthorized for that workspace).
- **Actual Behavior:** Live integration suite `documents-collaboration.integration.spec.ts` caught `AUTH_REQUIRED` and `document:sync-response` timeouts when clients emitted `document:join` immediately upon `connect`.
- **Error Messages / Sanitized Logs:**
  ```
  Expected: "FORBIDDEN"
  Received: "AUTH_REQUIRED"
  Timed out waiting for socket event "document:sync-response"
  ```
- **Steps to Reproduce:** Connect `socket.io-client` with valid JWT and emit `document:join` inside the `connect` callback while `handleConnection` awaits `prisma.user.findUnique`.
- **Initial Hypotheses:** NestJS executes `async handleConnection` concurrently after Socket.IO already accepted the namespace connection and emitted `connect` to the client, causing `document:join` to arrive before `socketSessions.set(client.id, ...)` ran.
- **Investigation Performed:** Reviewed `CollaborationGateway.handleConnection` and Socket.IO namespace handshake lifecycle (`OnGatewayInit` `server.use` middleware).
- **Root Cause:** Authentication ran in `async handleConnection` rather than Socket.IO namespace middleware (`server.use`), so `connect` fired before session registration finished.
- **Alternative Solutions Considered:**
  1. Queueing early events until `handleConnection` resolves (fragile and error-prone).
  2. Authenticating inside Socket.IO `server.use(...)` middleware in `afterInit` so `next()` is called only after JWT + PostgreSQL user verification completes.
- **Fix Implemented:** Moved origin and JWT authentication into `afterInit(server: Namespace)` `server.use(...)` middleware, attaching verified session to `socket.data`, and registering `socketSessions` synchronously in `handleConnection`. Updated `YjsSocketProvider` to also handle `connect_error` token refresh.
- **Verification Results:** Pending re-run of `documents-collaboration.integration.spec.ts`.
- **Regression Tests Added:** `backend/test/documents-collaboration.integration.spec.ts` connects and emits `document:join` immediately on `connect`.
- **Current Resolution Status:** RESOLVED (verified on re-run after fixing plain-text trailing space check)

---

## ISS-005 — Browser `offline`/`online` Events Left WebSocket Connected or Status Stuck `Offline`

- **Issue ID:** ISS-005
- **Related Task ID:** P2-08 / P2-12
- **Date Identified:** 2026-12-08
- **Expected Behavior:** When browser goes offline (`navigator.onLine = false`), WebSocket closes cleanly so offline edits queue locally in `Y.Doc`; when browser comes back online, socket reconnects, resyncs via state vectors, and transitions status badge back to `Connected`.
- **Actual Behavior:** Playwright `context.setOffline(true)` fired `window`'s `offline` event (`connectionStatus = 'offline'`) without disconnecting the localhost Socket.IO connection; on `setOffline(false)`, `handleOnline` saw `socket.connected === true` and skipped updating `connectionStatus`, leaving the badge stuck at `Offline`.
- **Error Messages / Sanitized Logs:**
  ```
  Error: expect(locator).toBeVisible() failed — Locator: getByText('Connected')
  Snapshot showed: "Offline Saved EDITOR" while edits had already converged.
  ```
- **Steps to Reproduce:** Open collaborative editor in Playwright, call `contextB.setOffline(true)`, edit in both tabs, call `contextB.setOffline(false)`, observe status badge.
- **Initial Hypotheses:** `handleOffline` updated UI status without closing the active Socket.IO transport, and `handleOnline` only updated status inside `if (!this.socket.connected)`.
- **Investigation Performed:** Inspected Playwright `error-context.md` accessibility snapshot and `YjsSocketProvider` `handleOnline`/`handleOffline` handlers.
- **Root Cause:** `handleOffline` did not disconnect the transport and `handleOnline` did not restore `'connected'` state when the socket remained open.
- **Alternative Solutions Considered:** Disconnecting Socket.IO explicitly in `handleOffline` and reconnecting with `document:join` state-vector sync in `handleOnline`.
- **Fix Implemented:** Updated `handleOffline` to call `this.socket?.disconnect()` (truly queueing edits locally in `Y.Doc`) and `handleOnline` to reconnect via `this.socket.connect()` (or `reconnectWithFreshToken()` if access token is missing) and restore `'connected'` state upon `document:sync-response`.
- **Verification Results:** Playwright Test 4 (`recovers edits across temporary client disconnect and enforces live role downgrade to VIEWER`) passed in 4.6 s against live servers.
- **Regression Tests Added:** `frontend/e2e/phase2-collaboration.spec.ts` ("recovers edits across temporary client disconnect and enforces live role downgrade to VIEWER").
- **Current Resolution Status:** RESOLVED

---

## ISS-006 — Orphaned Unsent `clientUpdateId` in `pendingAckIds` Kept Save Status Stuck at `Saving...`

- **Issue ID:** ISS-006
- **Related Task ID:** P2-08 / P2-12
- **Date Identified:** 2026-12-08
- **Expected Behavior:** Once all active edits are durably acknowledged by the server, the save indicator transitions cleanly from `Saving...` to `Saved`.
- **Actual Behavior:** When Tiptap initialized its empty paragraph in `Y.Doc` before the initial WebSocket handshake finished, `doc.on('update')` added an unsent `clientUpdateId` to `pendingAckIds`; on `document:sync-response`, the diff was sent under a new `clientUpdateId`, stranding the original ID in `pendingAckIds` forever.
- **Error Messages / Sanitized Logs:**
  ```
  Error: expect(locator).toBeVisible() failed — Locator: getByText('Saved')
  Snapshot showed: "Connected Saving... OWNER"
  ```
- **Steps to Reproduce:** Open newly created document where Tiptap mounts before `document:join` completes, type text, observe `Saving...` badge never returning to `Saved`.
- **Initial Hypotheses:** Pre-connect `Y.Doc` updates inserted an ID into `pendingAckIds` that was never transmitted to the server.
- **Investigation Performed:** Inspected `YjsSocketProvider.ts` `doc.on('update')` and `document:sync-response` handlers.
- **Root Cause:** `pendingAckIds` tracked unsent offline/pre-connect updates with one-off UUIDs instead of only tracking actually emitted `document:update` messages.
- **Alternative Solutions Considered:** Tracking offline/pre-connect changes via a boolean `hasLocalUnsyncedEdits` flag and adding to `pendingAckIds` only when `socket.emit('document:update', ...)` actually fires.
- **Fix Implemented:** Moved `clientUpdateId` generation and `pendingAckIds.add(...)` strictly inside `if (this.socket?.connected)`, tracked pre-connect/offline edits with `hasLocalUnsyncedEdits`, and cleared in-flight `pendingAckIds` into `hasLocalUnsyncedEdits` on disconnect.
- **Verification Results:** Consecutive Playwright E2E runs via `node scripts/run-e2e.mjs` passed 5/5 tests in 23.7s and 21.4s with `Saved` transitions completing reliably.
- **Regression Tests Added:** `frontend/e2e/phase2-collaboration.spec.ts` ("saves named version snapshot and synchronizes version restoration across active editors").
- **Current Resolution Status:** RESOLVED

---

## ISS-007 — Undrained `stdio: 'pipe'` Child Process Buffer + `spawnSync` Deadlocked NestJS Backend in `run-e2e.mjs`

- **Issue ID:** ISS-007
- **Related Task ID:** P2-12
- **Date Identified:** 2026-12-08
- **Expected Behavior:** Running all 5 Playwright E2E specs sequentially via `node scripts/run-e2e.mjs` completes without intermittent HTTP or Socket.IO timeouts on Test 5.
- **Actual Behavior:** Test 5 passed reliably when run alone (5.8s) or with live backend log draining (5/5 in 23.0s), yet intermittently hung for 5–10s under `node scripts/run-e2e.mjs` — stalling either `pageB`'s initial `Connecting` handshake (`documents?includeArchived=false` status `-1`, WebSocket `101` with no `document:sync-response`) or `pageA`'s `Saving...` -> `Saved` ack.
- **Error Messages / Sanitized Logs:**
  ```
  Error: expect(locator).toBeVisible() failed — Locator: getByText('Connected') / getByText('Saved')
  Trace 1-trace.network: GET .../documents?includeArchived=false -> status: -1
  Trace 3-trace.trace / 1-trace.trace: zero Socket.IO console errors
  ```
- **Steps to Reproduce:** Execute `node scripts/run-e2e.mjs` on Windows, allowing NestJS HTTP request logs from Tests 1–4 + Test 5 (~40–65 KB total) to accumulate in the undrained stdout pipe.
- **Initial Hypotheses:** Initially suspected `socket.io-client` Manager multiplexing under React 19 `<StrictMode>` (`forceNew: true` was added in `YjsSocketProvider` as defensive hardening), until Playwright trace inspection plus an async log-draining test run revealed the backend only stalled when `run-e2e.mjs` ran `spawnSync('playwright', ...)` with an undrained `stdio: 'pipe'` child backend.
- **Investigation Performed:** Inspected Playwright `.network` and `.trace` archives, isolated Test 5, ran all 5 tests with async pipe readers (5/5 passed), and examined `scripts/run-e2e.mjs` and `scripts/benchmark-phase2.mjs`.
- **Root Cause:** `scripts/run-e2e.mjs` spawned both `backend` (`node dist/main.js`) and `frontend` (`npm run dev`) with `stdio: 'pipe'` without attaching stream readers, and then blocked the parent Node event loop via `spawnSync`. Once NestJS stdout HTTP logs filled the small Windows anonymous pipe buffer around Test 5, `process.stdout.write` blocked the NestJS backend event loop mid-request/mid-frame. (`scripts/benchmark-phase2.mjs` had the same latent `stdio: 'pipe'` pattern.)
- **Alternative Solutions Considered:** Redirecting child stdio to temporary log files; using `stdio: 'ignore'` for Vite plus bounded in-memory `.on('data')` draining on `backend.stdout`/`backend.stderr` paired with async `spawn` for Playwright so the parent event loop continuously drains child pipes.
- **Fix Implemented:**
  1. Updated `syncspace/scripts/run-e2e.mjs` to drain `backend.stdout`/`backend.stderr` into a 100-line bounded tail buffer (printed only on failure), set Vite `frontend` to `stdio: 'ignore'`, and await async `spawn` instead of `spawnSync`.
  2. Updated `syncspace/scripts/benchmark-phase2.mjs` from `stdio: 'pipe'` to `stdio: 'ignore'`.
  3. Kept `forceNew: true` in `syncspace/frontend/src/lib/yjs-socket-provider.ts` to prevent Socket.IO `Manager` reuse across React 19 `<StrictMode>` double-mounts.
- **Verification Results:** Two consecutive runs of `cd syncspace && node scripts/run-e2e.mjs` passed 5/5 tests cleanly (23.7s and 21.4s).
- **Regression Tests Added:** `scripts/run-e2e.mjs` full 5-spec verification across consecutive runs.
- **Current Resolution Status:** RESOLVED

---

## ISS-008 — PostgreSQL 16 Rejected Unquoted Empty `ts_headline` Delimiters (`42601`)

- **Issue ID:** ISS-008
- **Related Task ID:** P3-10 / P3-13
- **Date Identified:** 2026-12-08
- **Expected Behavior:** PostgreSQL `ts_headline` returns plain-text search snippets without HTML highlight tags when querying workspace documents and tasks.
- **Actual Behavior:** `GET /api/v1/workspaces/:workspaceId/search` failed with `500 Internal Server Error` and PostgreSQL SQLSTATE `42601`.
- **Error Messages / Sanitized Logs:**
  ```
  PrismaClientKnownRequestError: Raw query failed. Code: `42601`.
  Message: `invalid parameter list format: "MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel=, StopSel="`
  ```
- **Steps to Reproduce:** Execute `SearchService.searchWorkspace` against PostgreSQL 16 with unquoted empty `StartSel=, StopSel=` in `ts_headline` options.
- **Initial Hypotheses:** PostgreSQL `parse_tsdebug`/option parser requires explicit empty quotes (`StartSel="", StopSel=""`) rather than empty token values after `=`.
- **Investigation Performed:** Inspected live NestJS exception log in `phase3-productivity.integration.spec.ts` against PostgreSQL 16-alpine.
- **Root Cause:** Unquoted empty `StartSel=, StopSel=` syntax in the `ts_headline` option string is invalid in PostgreSQL.
- **Alternative Solutions Considered:** Stripping `<b>`/`</b>` in TypeScript after `ts_headline`; quoting empty delimiters `StartSel="", StopSel=""` directly in SQL avoids mutating user text that contains literal `<b>`.
- **Fix Implemented:** Changed both `ts_headline` calls in `backend/src/search/search.service.ts` to `'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'`.
- **Verification Results:** `npm run test:integration` passed all 6 suites / 21 tests including live Yjs-edit-to-search freshness, and Playwright E2E `Ctrl+K` search test passed cleanly.
- **Regression Tests Added:** `backend/test/phase3-productivity.integration.spec.ts` ("indexes recently edited collaborative documents for immediate workspace search...") and `frontend/e2e/phase3-productivity.spec.ts`.
- **Current Resolution Status:** RESOLVED

---

## ISS-009 — Native HTML `autoFocus` Stole Focus Before `useFocusTrap` Captured the Modal Trigger

- **Issue ID:** ISS-009
- **Related Task ID:** P4-10 / P4-12
- **Date Identified:** 2026-12-09
- **Expected Behavior:** Opening `CreateWorkspaceModal` via keyboard (`Enter`), pressing `Escape` to dismiss the dialog, restores focus directly back to the triggering `Create workspace` button (`WCAG 2.1` dialog focus restoration).
- **Actual Behavior:** Closing `CreateWorkspaceModal` dropped focus to `document.body`, failing `await expect(openCreateBtn).toBeFocused()` in Playwright E2E Test 10.
- **Error Messages / Sanitized Logs:**
  ```
  Error: expect(locator).toBeFocused() failed
  Locator: getByRole('main').getByRole('button', { name: 'Create workspace' })
  Expected: focused
  Received: inactive
  ```
- **Steps to Reproduce:** Focus `Create workspace`, press `Enter` to mount `Modal` containing `<Input autoFocus />`, press `Escape`.
- **Initial Hypotheses:** Native `autoFocus` on `<input>` ran during React DOM commit before `useFocusTrap`'s `useEffect` executed, causing `document.activeElement` inside `useEffect` to already be the modal's `<input>` instead of the trigger button.
- **Investigation Performed:** Inspected `useFocusTrap.ts`, `Modal.tsx`, `CreateWorkspaceModal.tsx`, `ConfirmDialog.tsx`, and `DocumentTree.tsx`.
- **Root Cause:** Native HTML `autoFocus` focuses the modal input synchronously during DOM insertion prior to `useEffect` execution; when the modal later unmounts, `document.contains(previouslyFocused)` is `false` because `previouslyFocused` pointed to the removed modal input rather than the trigger button.
- **Alternative Solutions Considered:** Ref-tracking `document.activeElement` during React render; instead, replacing native `autoFocus` with declarative `data-autofocus` and focusing `initialFocusRef?.current ?? container.querySelector('[data-autofocus]:not([disabled])')` cleanly inside `useFocusTrap.ts` avoids ref mutation in render and satisfies React lint rules.
- **Fix Implemented:** Updated `frontend/src/hooks/useFocusTrap.ts` and replaced `autoFocus` with `data-autofocus` in `CreateWorkspaceModal.tsx`, `ConfirmDialog.tsx`, and `DocumentTree.tsx`.
- **Verification Results:** Full Playwright E2E suite passed `10/10` including explicit `await expect(openCreateBtn).toBeFocused()` and `await expect(searchBtn).toBeFocused()`.
- **Regression Tests Added:** `frontend/e2e/phase4-reliability-a11y.spec.ts` ("supports modal focus traps, Escape focus restoration, rapid document/workspace switching, and multi-tab logout sync").
- **Current Resolution Status:** RESOLVED

---

## ISS-010 — Local Docker Hub Image Pull Blocked by Corporate/Desktop Proxy `x509` Certificate Authority (`P4-13`)

- **Issue ID:** ISS-010
- **Related Task ID:** P4-13
- **Date Identified:** 2026-12-09
- **Expected Behavior:** Running `docker compose -p syncspace-prod-verify -f docker-compose.prod.yml up -d --build` pulls `node:22-alpine` and `nginxinc/nginx-unprivileged:1.27-alpine`, builds both multi-stage images, runs `migrator`, and boots the full isolated stack on `:8080`.
- **Actual Behavior:** BuildKit aborted when fetching anonymous registry auth tokens from `https://auth.docker.io/token` through Docker Desktop's local proxy (`http.docker.internal:3128`) due to an untrusted TLS certificate chain.
- **Error Messages / Sanitized Logs:**
  ```
  failed to authorize: failed to fetch anonymous token: Get "https://auth.docker.io/token?scope=repository%3Alibrary%2Fnode%3Apull&service=registry.docker.io": tls: failed to verify certificate: x509: certificate signed by unknown authority
  ```
- **Steps to Reproduce:** Execute `docker compose -p syncspace-prod-verify -f docker-compose.prod.yml up -d --build` inside `syncspace/` on the current Windows host (`Docker 29.7.2`, `HTTPProxy=http.docker.internal:3128`).
- **Initial Hypotheses:** Host/Docker Desktop proxy performs TLS inspection or requires an external CA trust certificate not present in the Linux VM trust store; bypassing TLS verification is disallowed by project security rules.
- **Investigation Performed:** Checked `docker images` (`postgres:16-alpine`, `redis:7-alpine`, `nginx:latest` already cached locally; no `node:22-alpine` or `nginx-unprivileged` cached), validated `docker compose -f docker-compose.prod.yml config --quiet` (`exit 0`), and verified `nginx.conf` + production `node dist/main` + `frontend/dist` (`VITE_API_URL=/api/v1`, `VITE_WS_URL=""`) inside cached `nginx:latest` container via `node scripts/smoke-docker.mjs --local-nginx`.
- **Root Cause:** Local Docker Engine proxy (`http.docker.internal:3128`) external TLS verification failure on `auth.docker.io` (host environment issue outside application code).
- **Alternative Solutions Considered:** Disabling TLS verification or switching Dockerfiles to unrelated cached project images (rejected — insecure and unportable). Kept genuine multi-stage non-root Dockerfiles intact and verified runtime proxy/bundle parity via cached `nginx:latest` + production backend (`smoke-docker.mjs --local-nginx`), while keeping full `docker build` verification in `.github/workflows/ci.yml`.
- **Fix Implemented:** Documented honest environment boundary in `TECHNICAL_DEBT.md` (`TD-009`), `DEPLOYMENT.md`, `ROADMAP.md`, and `PHASE_4_ACCEPTANCE_REPORT.md`; live `nginx.conf` + production build verification passed all smoke checks (`status: PASS`).
- **Regression Tests Added:** `scripts/smoke-docker.mjs` (both default Compose target mode and `--local-nginx` mode) + `.github/workflows/ci.yml` `docker-build` job.
- **Current Resolution Status:** RESOLVED IN CI (Verified on `ubuntu-latest` GitHub Actions run `48267188033`; local Windows Docker Desktop proxy quirk remains host-only)

---

## ISS-011 — GitHub Actions `npm ci` `EUSAGE` Lockfile Rejection Under Node 22 (`npm@10.x`) vs Local Node 24 (`npm@11.6.0`)

- **Issue ID:** ISS-011
- **Related Task ID:** Release Publication / CI Verification
- **Date Identified:** 2026-12-09
- **Expected Behavior:** Running `npm ci` inside `backend/` on GitHub Actions `ubuntu-latest` (`actions/setup-node@v4` with `node-version: 22`) and `backend/Dockerfile` (`node:22-alpine`) installs dependencies cleanly from `backend/package-lock.json`.
- **Actual Behavior:** On the first GitHub Actions run (`https://github.com/SathvikBhaskar/syncspace/actions/runs/48263432286`, commit `781fc3a`), `Frontend Lint, Typecheck, Build & Audit` passed, whereas both `Backend Lint, Build, Tests & Audit` (Step 5) and `Docker Compose & Multi-Stage Production Stack Verification` (Step 4) failed in `< 1 s` at `npm ci`.
- **Error Messages / Sanitized Logs:**
  ```
  npm error code EUSAGE
  npm error `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file with `npm install` before continuing.
  npm error Missing: chokidar@4.0.3 from lock file (x3)
  npm error Missing: readdirp@4.1.2 from lock file (x3)
  ```
- **Steps to Reproduce:** Run `npx -y npm@10.9.2 ci --dry-run` inside `syncspace/backend/` against the `npm@11.6.0`-generated `backend/package-lock.json`.
- **Initial Hypotheses:** `npm@11.6.0` (bundled with local Node `v24.8.0`) hoisted/omitted separate nested entries for `chokidar@4.0.3` and `readdirp@4.1.2` across three transitive callers (`@nestjs/schematics` / webpack/watcher chains while top-level `chokidar` resolved to `5.0.0`), causing `npm@10.x`'s strict `npm ci` tree validator on Node 22 runners to fail with `EUSAGE`.
- **Investigation Performed:** Checked GitHub Actions run `48263432286` step timings (`< 1 s` failure at `npm ci`), compared `backend/package.json` vs `backend/package-lock.json` (`check_backend_lock.mjs`), and reproduced the exact `EUSAGE` error locally with `npx -y npm@10.9.2 ci --dry-run`.
- **Root Cause:** Lockfile tree-validation divergence between `npm@11.6.0` (Node 24 local lockfile generation) and `npm@10.x` (Node 22 CI and `node:22-alpine` Docker images) on nested `chokidar@4.0.3` / `readdirp@4.1.2` entries.
- **Alternative Solutions Considered:** Upgrading CI & Dockerfiles solely to Node 24 / `npm@11` (rejected because declared `"engines"` intentionally supports `^20.19.0 || ^22.12.0 || >=24.0.0`, so `npm@10` on Node 22 must work cleanly).
- **Fix Implemented:** Regenerated `backend/package-lock.json` cleanly via `npx -y npm@10.9.2 install --package-lock-only` without changing application dependencies or loosening lint/test checks.
- **Verification Results:** `npx -y npm@10.9.2 ci --dry-run`, `npx -y npm@10.9.2 ci --omit=dev --dry-run`, and local `npm@11.6.0` `npm ci --dry-run` all exited `0`; `backend` lint, build, and unit suite passed cleanly.
- **Regression Tests Added:** Live `SyncSpace CI` execution (`backend` + `docker-build` jobs) on `ubuntu-latest`.
- **Current Resolution Status:** RESOLVED
- **Lessons Learned:** When supporting Node `20.19+` / `22.12+` / `24+` with lockfiles, validate `npm ci` compatibility against `npm@10` as well as local `npm@11` whenever nested multi-major dev dependencies (`chokidar` 4 vs 5) exist.

---

## ISS-012 — `smoke-docker.mjs` Checked `columns[].tasks` Instead of Top-Level `board.tasks` After Stack Restart

- **Issue ID:** ISS-012
- **Related Task ID:** Release Publication / CI Docker Compose Verification
- **Date Identified:** 2026-12-09
- **Expected Behavior:** After restarting `postgres`, `redis`, `backend`, and `frontend` in `SyncSpace CI #3` (`https://github.com/SathvikBhaskar/syncspace/actions/runs/48266212347`, commit `8f0ff2e`), Step 8 (`node scripts/smoke-docker.mjs --compose-project syncspace-ci-prod`) verifies that the moved Kanban task persisted in its destination column.
- **Actual Behavior:** Multi-stage Docker build, health checks, `migrator` exit `0`, zero host ports on Postgres/Redis, non-root UIDs, full container restart, health recovery, post-restart login, and post-restart search persistence all passed, then `smoke-docker.mjs:364` failed asserting `(persistedDstCol?.tasks ?? []).some(...)`.
- **Error Messages / Sanitized Logs:**
  ```
  AssertionError [ERR_ASSERTION]: Expected moved task <taskId> to persist in destination column after restart
  ```
- **Steps to Reproduce:** Inspect `BoardsService.getBoardDetail` (`backend/src/boards/boards.service.ts`) vs `scripts/smoke-docker.mjs:363-366`.
- **Initial Hypotheses:** `GET /api/v1/boards/:boardId` returns `tasks` as a separate top-level array alongside `columns`, not nested inside `columns[i].tasks`.
- **Investigation Performed:** Read `BoardsService.getBoardDetail` (`backend/src/boards/boards.service.ts`): confirms the API returns `{ ...board, myRole, columns, tasks }`. Local `--local-nginx` runs had previously passed because restart verification (`Step 7`) only executed when `--compose-project` was passed in CI.
- **Root Cause:** Test script property-path mismatch (`persistedDstCol?.tasks` instead of `(postBoardJson?.tasks ?? []).find((t) => t.id === taskJson.id)?.columnId === dstCol.id`).
- **Alternative Solutions Considered:** Nesting tasks inside columns in the REST response (rejected — breaking frontend API contract). Fixed the smoke verification assertion to match the documented REST schema.
- **Fix Implemented:** Updated `scripts/smoke-docker.mjs` lines 363–367 to locate `taskJson.id` inside `postBoardJson.tasks` and assert `persistedTask?.columnId === dstCol.id`.
- **Verification Results:** Executed via GitHub Actions `SyncSpace CI` (`docker-build` job) on `ubuntu-latest`.
- **Regression Tests Added:** Live `scripts/smoke-docker.mjs --compose-project syncspace-ci-prod` restart recovery check in `.github/workflows/ci.yml`.
- **Current Resolution Status:** RESOLVED
- **Lessons Learned:** Always verify newly added post-restart script paths against live service return schemas, not assumptions about nested payloads.

---

## ISS-013 — Unexpired Access JWT Remained Accepted for HTTP & WS Reconnection After `logoutAll` and `changePassword`

- **Issue ID:** ISS-013
- **Related Task ID:** Post-`v1.0.0` External Audit Security Remediation
- **Date Identified:** 2026-12-09
- **Expected Behavior:** Calling `POST /api/v1/auth/logout-all` or `PATCH /api/v1/users/me/password` must immediately invalidate previously issued access JWTs for both HTTP endpoints and new WebSocket `/collaboration` handshakes (not only refresh cookies and already-open sockets).
- **Actual Behavior:** Source inspection identified that while `logoutAll` and `changePassword` revoked PostgreSQL `refresh_tokens` and emitted `user.sessions_revoked` to active rooms, `JwtStrategy.validate` and `CollaborationAuthService.authenticateSocket` checked only signature, expiration, `type === 'access'`, and user existence (`id`), allowing an already-issued 15-minute access JWT to succeed on HTTP requests and new Socket.IO connections until expiry.
- **Steps to Reproduce:** Log in to obtain an access JWT, call `POST /api/v1/auth/logout-all` or `PATCH /api/v1/users/me/password`, then replay the earlier access JWT against `GET /api/v1/auth/me` or a new `/collaboration` Socket.IO connection.
- **Root Cause:** Stateless access JWT payloads lacked a DB-backed session version claim (`tokenVersion`) checked against `users.token_version`.
- **Alternative Solutions Considered:** Short-lived Redis JTI blacklist per access token (requires tracking every issued token and Redis outage fallback); adding an integer `token_version` column on `users` keeps validation inside the existing single PostgreSQL user lookup (`JwtStrategy.validate` & `CollaborationAuthService.authenticateSocket`) with atomic `Prisma` increment inside `$transaction`.
- **Fix Implemented:** Added `User.tokenVersion` (`20261209153000_add_user_token_version`), included `tv` claim in `AuthService.signAccessToken`, enforced `user.tokenVersion === payload.tv` in both `JwtStrategy` and `CollaborationAuthService`, and atomically incremented `tokenVersion` inside `AuthService.logoutAll` and `UsersService.changePassword` transactions (`0b0b113`).
- **Verification Results:** Unit tests (`jwt.strategy.spec.ts`, `auth.service.spec.ts`, `users.service.spec.ts` — `63/63`), live HTTP & Socket.IO revocation tests (`auth-users.integration.spec.ts`, `phase4-collaboration-races.integration.spec.ts` — `32/32`), and full Playwright E2E (`11/11`) all passed cleanly.
- **Regression Tests Added:** `backend/src/auth/strategies/jwt.strategy.spec.ts`, `backend/test/auth-users.integration.spec.ts` (`logout-all` & `changePassword` HTTP `401`), and `backend/test/phase4-collaboration-races.integration.spec.ts` (`AUTH_REQUIRED` WS reconnect rejection after both `logoutAll` & `changePassword`).
- **Current Resolution Status:** RESOLVED
- **Lessons Learned:** Revoking refresh tokens and kicking live sockets is insufficient if short-lived access JWTs are checked purely by existence rather than a monotonically incremented session version.
