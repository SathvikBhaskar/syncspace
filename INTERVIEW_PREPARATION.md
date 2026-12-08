# SyncSpace — Interview Preparation Guide

> Every answer below corresponds directly to the implemented Phase 1 codebase and verified tests/benchmarks.

## 1. 30-Second Pitch

SyncSpace is a full-stack multi-tenant collaborative workspace built with React, TypeScript, NestJS, PostgreSQL, Prisma, and Redis. In Phase 1, I built the security and multi-tenancy foundation: Argon2id authentication, short-lived in-memory access JWTs paired with atomic rotating `HttpOnly` refresh cookies with reuse-detection family revocation, live PostgreSQL-backed RBAC across workspaces, and cryptographically hashed email-bound team invitations—verified with Jest unit/integration suites and Playwright end-to-end tests.

## 2. Two-Minute Walkthrough (Phase 1)

- **Auth & Session Security:** `AuthService` hashes passwords with Argon2id and stores only `SHA-256` hashes of 48-byte CSPRNG refresh tokens in PostgreSQL. On `/auth/refresh`, a Prisma `$transaction` atomically revokes the old token (`replacedById`) and issues a replacement in the same `familyId`; if an already-revoked token is replayed, the entire family is revoked. The React client holds the access JWT only in memory and coordinates concurrent tab refreshes via `navigator.locks` and `BroadcastChannel`.
- **Multi-Tenant Isolation & RBAC:** Every workspace endpoint runs through `WorkspaceMemberGuard`, which validates UUID syntax and queries `workspace_members` live in PostgreSQL so role downgrades or removals apply immediately rather than waiting up to 15 minutes for JWT expiration. A centralized matrix (`permissions.ts`) separates `OWNER`, `ADMIN`, `EDITOR`, and `VIEWER`, preventing `ADMIN` self-escalation or last-owner removal.
- **Invitations:** `InvitationsService` stores `SHA-256` hashes of 32-byte tokens with 7-day expiry, binds acceptance to the invited email, and claims `PENDING -> ACCEPTED` atomically.

## 3. Phase 1 Technical Q&A

- **Why keep access tokens in memory instead of `localStorage`?** Any XSS script can read `localStorage`. Keeping the 15-minute JWT in JS memory and the refresh token in an `HttpOnly`, `SameSite=Lax` cookie paired with `CsrfOriginGuard` (`X-Requested-With: SyncSpace` + `Origin` check) protects against both token theft via XSS and CSRF.
- **How do you prevent multi-tab refresh races from triggering reuse detection?** `frontend/src/lib/api.ts` shares a single in-flight `refreshPromise` per tab and acquires a cross-tab Web Lock (`navigator.locks.request('syncspace_auth_refresh')`) before calling `/auth/refresh`, then broadcasts the new token via `BroadcastChannel('syncspace-auth')`.
- **Why check workspace membership in PostgreSQL on every request?** Checking membership live ensures a downgraded or removed member loses privileges on the very next request rather than keeping stale permissions until their 15m JWT expires. Our Phase 1 benchmark showed this adds ~2.1 ms median overhead (`5.27 ms` p50 vs `3.18 ms` for `/auth/me`).

## 4. Real Bugs Investigated & Solved

1. **`ISS-001` (Module format mismatch under Jest):** NestJS 12 switched `@nestjs/common` to ESM-only while `@nestjs/throttler@6.8.0` shipped CommonJS calling `require('@nestjs/common')`, failing inside Jest 30 on Node `v24.8.0`. Standardized the backend on NestJS 11 CommonJS + Prisma `moduleFormat = "cjs"`.
2. **`ISS-002` (Transaction rollback swallowed `EXPIRED` status):** Updating an expired invitation's status to `EXPIRED` inside `prisma.$transaction` and then throwing `BadRequestException` caused PostgreSQL to roll back the `EXPIRED` transition (`workspaces-rbac-invitations.integration.spec.ts` caught it). Fixed by returning `{ outcome: 'expired' }` from `$transaction`, committing `EXPIRED` outside, and then throwing `400`.
