# SyncSpace — Final Codebase, Secret & Dependency Review (`P5-01` / `P5-02`)

- **Date:** 2026-12-09
- **Baseline Reviewed Commit:** `456092a` (`main`, 50 total commits in Git history)
- **Scope:** Full reviewer-style audit across backend modules, frontend architecture, infrastructure/Docker/CI configurations, full 50-commit Git history secret/path scan, dependency vulnerability review, and third-party license compatibility.
- **Note:** This is an internal engineering code review paired with automated linting, builds, live integration tests, and security scans — it is not a third-party external penetration test or formal compliance certification.

---

## 1. Deployment Blocker Investigation (`P5-01` / `ISS-010` / `TD-009`)

| Check | Command / Evidence | Result |
| :--- | :--- | :--- |
| Windows host TLS reachability to Docker Registry auth | `Invoke-WebRequest -Uri 'https://auth.docker.io/token?service=registry.docker.io'` | **`200 OK`** on Windows host |
| Docker Desktop Engine proxy settings | `docker info --format "OSType={{.OSType}} ServerVersion={{.ServerVersion}} HTTPProxy={{.HTTPProxy}} HTTPSProxy={{.HTTPSProxy}} NoProxy={{.NoProxy}}"` | `ServerVersion=29.7.2`, `HTTPProxy=http.docker.internal:3128`, `HTTPSProxy=http.docker.internal:3128`, `NoProxy=hubproxy.docker.internal` |
| Multi-stage image pull (`node:22-alpine`, `nginxinc/nginx-unprivileged:1.27-alpine`) | `docker compose -p syncspace-prod-verify -f docker-compose.prod.yml up -d --build` | Failed inside Linux VM proxy TLS handshake: `x509: certificate signed by unknown authority` |
| Cached local runtime proxy parity | `node scripts/smoke-docker.mjs --local-nginx` (`nginx:latest` + `frontend/nginx.conf` + production `node dist/main`) | **PASS** (SPA fallback, security headers, health, cookie refresh, board move, Socket.IO Yjs ACK, search) |

- **Decision (`P5-01` & Release Closure):** Refused to disable TLS verification, configure insecure registries, or install unverified root certificates. **Full Docker deployment remains unverified** (`ISS-010` / `TD-009`) on this Windows host until the complete production stack builds and runs on a clean Linux CI runner (`.github/workflows/ci.yml` `docker-build`) or a Docker Desktop environment trusting the host proxy CA.

---

## 2. Full Git History Secret, Artifact & Private-Path Scan (`P5-02` & Release Closure)

Executed across all **59 commits** (`git rev-list --count --all`, `git log --all -p --no-renames`, `git ls-files`, and `git grep`):

- **Tracked sensitive files:** `0` real `.env`, `.pem`, `.key`, `id_rsa`, `.dump`, `.sqlite` files (`trackedRisky` matched only template `.env.example` and `backend/.env.example`).
- **Private keys / cloud API keys (`AKIA...`, `AIza...`, `sk_live_...`, `ghp_...`):** **`0` hits** across all 59 commits.
- **Database / JWT secret patterns in history:** `0` hits in application source or production secrets (`nonTestHits: 0 []`); pattern matches occur strictly inside documented examples (`docker-compose.prod.yml`, `.env.example`), CI config (`ci.yml`), or local `syncspace_test` helpers (`backend/test/test-db.helper.ts`, `scripts/*.mjs`).
- **Machine-specific absolute paths (`C:\Users\...`, `C:\Desktop\...`):** **`0` real machine paths** in tracked files or commit diffs (only Git `Author` metadata and this documentation checklist line reference the pattern).
- **Demonstration Assets (`docs/assets/*`):** `12` PNG screenshots + `1` `architecture.svg` + `1` `23.6 s` WebM walkthrough (`demo-walkthrough.webm`) use strictly seeded fictional demo identities (`@syncspace.demo`, `Product Engineering Team`), with zero private paths or credentials visible.

---

## 3. Dependency Advisories & License Compatibility (`P5-02` & Release Closure)

### 3.1 Third-Party Direct & Transitive Dependency Licenses
- **Direct Runtime Dependencies:** `backend/package.json` (`28` deps: `23 MIT`, `4 Apache-2.0`, `1 BSD-2-Clause`) and `frontend/package.json` (`23` deps: `21 MIT`, `1 Apache-2.0`, `1 ISC`) are `100%` permissive OSI licenses.
- **Transitive Lockfile Audit (`package-lock.json`):**
  - `backend/package-lock.json` (`875` total packages: `219` runtime, `656` dev-only): Runtime tree comprises `182 MIT`, `12 Apache-2.0`, `10 ISC`, `6 0BSD`, `4 BSD-2-Clause`, `3 BSD-3-Clause`, `1 PSF-2.0`, and `pause@0.0.1` (unannotated in `package.json`, MIT license verified in `Readme.md`) — `0` GPL/AGPL/SSPL copyleft dependencies (`1` dev-only `EPL-2.0` test/tooling dep).
  - `frontend/package-lock.json` (`210` total packages: `89` runtime, `121` dev-only): Runtime tree comprises `86 MIT`, `1 Apache-2.0`, `1 ISC`, `1 0BSD` — `0` GPL/AGPL/SSPL copyleft dependencies (`12` dev-only `MPL-2.0` packages).
- **License Readiness:** `100%` of direct and transitive **runtime** packages are compatible with **MIT License** adoption (pending owner authorization to add the `LICENSE` file).

### 3.2 Vulnerability Re-Evaluation (Without `npm audit fix --force`)
- **Backend (`npm audit`):** `25` total (`0` critical, `6` high, `19` moderate dev-only); **`--omit=dev`: `3 high`** (`prisma -> @prisma/config -> effect <=3.22.0`, `GHSA-7589-6fvf-x4pw`). Runtime HTTP/WebSocket handlers never invoke Prisma CLI or `Schema.TemplateLiteral`, and `backend/Dockerfile` isolates Prisma CLI to the `migrator` stage (`TD-002`, `npm audit fix --force` downgrades Prisma `7 -> 6.12.0`).
- **Frontend (`npm audit` & `--omit=dev`):** **`3 high`** (`0` critical, `0` moderate): `socket.io-client -> engine.io-client -> ws 8.0.0–8.22.2` (`GHSA-37g9-w4hg-h9qr`). Browser bundles use native `window.WebSocket` rather than Node `ws` (`TD-006`, `npm audit fix --force` proposes a breaking downgrade `4.8.4 -> 4.2.0`).

---

## 4. Architecture & Codebase Audit Findings (`FCR-001`–`FCR-008`)

| Finding ID | Severity | Location | Finding Description & Impact | Recommendation / Actual Remediation | Verification Evidence | Status |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: |
| **FCR-001** | **Low** | `backend/src/auth/auth.service.ts:206-226` | Concurrent same-token `/auth/refresh` requests create a replacement row before `updateMany({ where: { id, revokedAt: null } })` checks conflict; if TX1 already committed, TX2 revokes all `familyId` rows including TX2's uncommitted row (`reused` path revokes family properly, matching design intent) while frontend `navigator.locks` prevents concurrent tab calls. | Audited and retained; transaction cleanup preserves reuse detection cleanly across concurrent DB races. | `concurrency.integration.spec.ts`, `auth-users.integration.spec.ts` | **ACCEPTED / VERIFIED** |
| **FCR-002** | **Low** | `backend/src/workspaces/workspaces.service.ts:316-324`, `446-459` | Verified whether `updateMemberRole` and `transferOwnership` emitted WebSocket notifications inside or post-transaction. Both emit `CollaborationEventsService` strictly inside `.then(...)` *after* `prisma.$transaction` commits, avoiding false broadcasts on rollback. | No change needed; post-commit boundary verified. | `workspaces-rbac-invitations.integration.spec.ts`, `documents-collaboration.integration.spec.ts` | **VERIFIED** |
| **FCR-003** | **Low** | `backend/src/common/filters/all-exceptions.filter.ts:36-70` | Verified centralized error serialization hides stack traces from clients, preserves `HealthController` `503` payload shape, maps Prisma `P2002/P2025/P2003` codes to `409/404/400`, and forwards `latestTask` on `expectedVersion` `409` conflicts. | Compliant; zero internal DB schema leakage. | `phase4-reliability.integration.spec.ts`, `phase3-productivity.integration.spec.ts` | **VERIFIED** |
| **FCR-004** | **Medium** *(Deployment Config Hardened)* | `docker-compose.prod.yml:65`, `docker-compose.prod.local.yml`, `backend/src/auth/auth.controller.ts:151` | `docker-compose.prod.yml` previously defaulted `${COOKIE_SECURE:-false}`, risking non-`Secure` refresh cookies if deployed over HTTPS without override. | Updated `docker-compose.prod.yml` to default `COOKIE_SECURE: ${COOKIE_SECURE:-true}` and introduced explicit `docker-compose.prod.local.yml` (`COOKIE_SECURE: "false"`) strictly for plain HTTP `localhost:8080` smoke checks. | `docker compose -f docker-compose.prod.yml config --quiet` & `smoke-docker.mjs --local-nginx` | **RESOLVED** |
| **FCR-005** | **Low** | `frontend/src/lib/api.ts:90-106`, `145-154` | Single-flight `refreshPromise` + `navigator.locks('syncspace_auth_refresh')` + `!isAuthEndpoint` guard cleanly prevents infinite refresh retry loops and synchronizes multi-tab logout via `BroadcastChannel('syncspace-auth')`. | Verified across reloads and multi-tab E2E tests. | `phase1.spec.ts`, `phase4-reliability-a11y.spec.ts` | **VERIFIED** |
| **FCR-006** | **Low** | `frontend/src/lib/yjs-socket-provider.ts:519-541`, `workspace-socket.ts:176-190` | Audited socket cleanup, window `online`/`offline` listener removal, awareness timer clear, and `Y.Doc.destroy()` on document switch/unmount (`destroyed` flag blocks late callbacks). | Clean lifecycle teardown confirmed; verified rapid document switching in Playwright Test 10. | `phase4-reliability-a11y.spec.ts` | **VERIFIED** |
| **FCR-007** | **Low** | `backend/src/collaboration/document-room.manager.ts`, `document-persistence.service.ts` | Audited `previewDoc` staging, single-SQL `getBatchCommitAuthState`, `SELECT ... FOR UPDATE` locks, `onModuleDestroy` batch flush, `user.sessions_revoked`, and `document.archive_changed` handlers. Single-process in-memory room state remains intentional (`TD-005` / `P4-16`). | Architecture & bounds confirmed cleanly. | `phase4-collaboration-races.integration.spec.ts`, `phase4-reliability.integration.spec.ts` | **VERIFIED** |
| **FCR-008** | **Info** *(Hardened)* | `backend/src/main.ts:34-49`, `backend/src/config/env.validation.ts:35`, `docker-compose.prod.yml:66`, `frontend/nginx.conf` | Swagger (`/api/docs`) previously mounted unconditionally even when `NODE_ENV=production`; `nginx.conf` applies `nosniff`, `DENY`, `Referrer-Policy`, immutable `/assets/` cache, `no-store` `index.html`, and WS upgrade headers on `/socket.io/`. | Gated Swagger mounting behind `SWAGGER_ENABLED` (enabled automatically outside production, disabled by default when `NODE_ENV=production` and explicitly `SWAGGER_ENABLED=false` in `docker-compose.prod.yml`); verified `/api/docs` returns `404` under `--local-nginx` production mode. | `smoke-docker.mjs --local-nginx` (`GET /api/docs -> 404`) & Nginx proxy checks | **RESOLVED** |
