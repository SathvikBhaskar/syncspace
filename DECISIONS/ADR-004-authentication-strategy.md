# ADR-004: Authentication & Refresh Token Rotation Strategy

- **Status:** Accepted
- **Date:** 2026-12-08

## Context and Problem

SyncSpace supports both stateless REST API calls and persistent WebSocket connections across multi-tenant workspaces. We need secure authentication that protects user passwords, supports short-lived access tokens for HTTP and WebSocket handshakes, allows session revocation, and detects refresh token theft.

## Available Alternatives

1. **Short-lived JWT Access Tokens (15m) + Rotating Database-Backed Refresh Tokens (7d)**
2. **Long-lived JWTs without refresh tokens**
3. **Server-side opaque session cookies only**

## Selected Solution

Short-lived JWT access tokens (`15m`) paired with rotating, hashed, database-persisted refresh tokens (`7d`) tracked by `familyId`, with Argon2/bcrypt password hashing and auth endpoint rate limiting.

## Reason for Selection

- Long-lived JWTs cannot be revoked promptly when permissions change or devices are compromised.
- Short-lived access JWTs enable fast stateless verification in REST guards and Socket.IO handshakes, while DB-backed refresh token rotation supports immediate logout revocation and automatic family invalidation upon reuse detection.

## Advantages

- Compromised refresh tokens trigger reuse detection and revoke the entire session family.
- Individual sessions/devices can be revoked cleanly.
- Standard Bearer JWT works uniformly across Swagger, REST clients, and Socket.IO `auth` payloads.

## Disadvantages

- Access tokens remain valid up to 15 minutes unless checked against a Redis revocation list or DB membership on sensitive operations.
- Requires careful client interceptor logic to avoid race conditions when parallel requests refresh simultaneously.

## Trade-offs

Trades the extra DB lookup during `/auth/refresh` for revocability, theft detection, and stateless speed on normal API requests.

## Consequences

- `RefreshToken` table stores `tokenHash` (SHA-256 of opaque token), `familyId`, `expiresAt`, and `revokedAt`.
- Backend membership/role guards query PostgreSQL (or short-TTL cache) so role downgrades take effect immediately even before access JWT expiry.

## Conditions Under Which This Decision Should Be Reconsidered

If immediate (<1s) global access-token revocation is required across all endpoints without any DB membership check, requiring a Redis JWT blacklist/jti check on every request.
