# SyncSpace — Security Architecture & Controls

## 1. Threat Model Overview

| Threat | Mitigation Strategy | Status |
| :--- | :--- | :--- |
| Cross-tenant workspace data access | Mandatory backend membership lookup on every workspace/doc/task/WS request | PLANNED |
| Credential stuffing / brute-force login | Rate limiting on `/auth/*` endpoints + Argon2/bcrypt hashing | PLANNED |
| Stolen / replayed refresh tokens | Hash refresh tokens at rest; rotate on every use; revoke token family on reuse | PLANNED |
| Unauthorized WebSocket room join or read-only write | Verify JWT at WS handshake; validate `WorkspaceMember` role before `doc:join` and `doc:update` | PLANNED |
| Stale permissions after role downgrade/removal | Revalidate membership on sensitive actions & disconnect/downgrade active sockets on role change | PLANNED |
| Stored XSS via rich-text content or comments | Tiptap structured schema + server-side HTML/payload sanitization where HTML is rendered | PLANNED |
| SQL Injection | Parameterized queries via Prisma ORM; strict DTO validation | PLANNED |
| Secret leakage | `.env` excluded via `.gitignore`; `.env.example` contains placeholders only | IMPLEMENTED |

## 2. Dependency & Audit Checks

- Run `npm audit` in both `backend/` and `frontend/` prior to Phase 4 Quality Gate and log results here.

## 3. Known Unresolved Risks

- None recorded beyond unimplemented Phase 1–3 controls (tracked in `ROADMAP.md`).
