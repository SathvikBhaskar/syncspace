# ADR-004: Authentication & Refresh Token Rotation Strategy

- **Status:** Accepted & Verified (Phase 1)
- **Date:** 2026-12-08

## Context and Problem

SyncSpace supports both stateless REST API calls and persistent WebSocket connections across multi-tenant workspaces. We need secure authentication that protects user passwords, avoids storing long-lived credentials in `localStorage`, supports session revocation across devices, detects refresh token theft, and handles concurrent expired-token requests across multiple browser tabs cleanly.

## Available Alternatives

1. **In-memory Short-lived Access JWT (15m) + HttpOnly `SameSite=Lax` Rotating Database-Backed Refresh Cookie (7d) + Web Locks / BroadcastChannel**
2. **Long-lived JWTs stored in `localStorage` without refresh tokens**
3. **Server-side opaque session cookies only**

## Selected Solution

Short-lived JWT access tokens (`15m`, held strictly in JavaScript memory) paired with cryptographically random opaque refresh tokens (`7d`) stored in an `HttpOnly`, `SameSite=Lax` cookie (`path=/api/v1/auth`) and persisted in PostgreSQL (`refresh_tokens`) only as `SHA-256` hashes grouped by `familyId`, protected by `CsrfOriginGuard` (`X-Requested-With: SyncSpace` + `Origin` check), Argon2id password hashing, and frontend single-flight + `navigator.locks` + `BroadcastChannel` multi-tab coordination.

## Reason for Selection

- `localStorage` tokens are exposed to any XSS payload; keeping the access JWT in memory and the refresh token in an `HttpOnly` cookie isolates refresh credentials from JS.
- Rotating refresh tokens atomically in PostgreSQL (`$transaction`) enables immediate reuse detection: if a rotated/revoked token is replayed, the entire `familyId` is revoked.
- Coordinating browser tabs via `navigator.locks` + `BroadcastChannel` prevents legitimate multi-tab concurrent refreshes from tripping reuse detection.

## Advantages

- Compromised refresh tokens trigger reuse detection and revoke the entire session family.
- Individual sessions (`POST /auth/logout`), all sessions (`POST /auth/logout-all`), and password changes (`PATCH /users/me/password`) revoke refresh tokens immediately.
- Live PostgreSQL membership lookup in `WorkspaceMemberGuard` ensures workspace role downgrades take effect immediately even before access JWT expiry.

## Disadvantages

- Reloading a browser tab performs one lightweight `/auth/refresh` call on mount to obtain a fresh in-memory access token.
- Requires `CsrfOriginGuard` (`X-Requested-With: SyncSpace`) on cookie-based auth routes.

## Trade-offs

Trades a one-time mount refresh and custom CSRF header requirement for XSS-resistant refresh storage, theft detection, and immediate server-side session revocation.

## Consequences

- `backend/src/auth/auth.service.ts` hashes passwords with `argon2.argon2id` and refresh tokens with `SHA-256`.
- `frontend/src/lib/api.ts` never persists tokens in `localStorage` or `sessionStorage`.

## Conditions Under Which This Decision Should Be Reconsidered

If cross-domain API hosting requires `SameSite=None; Secure` cookies or if immediate (<1s) revocation of access tokens across non-workspace routes is required via a Redis JWT `jti` denylist.
