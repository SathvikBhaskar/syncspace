# ADR-019: Multi-Stage Non-Root Docker Topology & Single-Instance Collaboration Boundary

- **Status:** Accepted (`P4-13`, `P4-16`) — Live Compose Build Locally Proxy-Blocked (`TD-009`), Reverse-Proxy Runtime Verified (`smoke-docker.mjs --local-nginx`)
- **Date:** 2026-12-09

## Context and Problem

Phase 4 required (a) hardening SyncSpace for reproducible production-like containerized deployment (`backend/Dockerfile`, `frontend/Dockerfile`, Nginx reverse proxy, internal DB/Redis networks, non-root execution) and (b) formally evaluating horizontal scaling limits (`P4-16`) given SyncSpace's in-memory `Y.Doc` collaboration architecture (`TD-005`).

## Available Alternatives

1. **Multi-stage non-root Docker images (`runner` / `migrator` / `nginx-unprivileged`) on internal Docker bridge networks + retain documented single-instance collaboration boundary (`NODE_ENV=production`, optional `COOKIE_SECURE`)**
2. **Add `@socket.io/redis-adapter`, distributed document lease locks, and Redis Streams room routing immediately in Phase 4**
3. **Run Prisma CLI and root containers in a single-stage image**

## Selected Solution

1. **Separated Multi-Stage Containers (`backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.prod.yml`):**
   - `postgres` and `redis` attach strictly to `networks: [internal]` (`internal: true`) with zero host-exposed ports.
   - `migrator` stage runs `npx prisma migrate deploy --config prisma7.config.ts` and exits cleanly before `backend` starts, keeping Prisma CLI dev dependencies (`TD-002`) out of the runtime container.
   - `backend` (`runner`) runs strictly `npm ci --omit=dev` compiled `dist/main` as `USER node` with Node `fetch` `HEALTHCHECK`.
   - `frontend` (`nginxinc/nginx-unprivileged:1.27-alpine`) listens on non-root port `8080`, serves immutable static assets, proxies `/api/` and `/socket.io/` (HTTP/1.1 Upgrade) to `backend:3001`, and applies security headers.
   - `docker-compose.prod.yml` enforces `COOKIE_SECURE=true` and `SWAGGER_ENABLED=false` by default (Swagger `/api/docs` disabled when `NODE_ENV=production` unless `SWAGGER_ENABLED=true`). `docker-compose.prod.local.yml` supplies an explicit localhost-only override (`COOKIE_SECURE=false`) for HTTP `localhost:8080` smoke checks, while relative `WS_URL` normalization (`workspace-socket.ts`, `yjs-socket-provider.ts`) keeps same-origin proxying intact.
2. **Explicit Single-Instance Collaboration Boundary (`P4-16`):** Confirmed and documented (`ARCHITECTURE.md §7.3`, `TD-005`) that SyncSpace's `DocumentRoomManager` requires a single authoritative backend instance (`209.6` ups across 50 editors at `~217 MB` RSS) unless document-affinity routing or distributed lease locking is built.

## Reason for Selection

Shipping multi-instance Socket.IO adapters without distributed `Y.Doc` ownership/lease fencing causes split-brain CRDT compaction and duplicate/lost updates, while unnecessary enterprise clustering violates SyncSpace's scope and `₹0` constraints. Meanwhile, isolating `migrator` and non-root `node`/`nginx-unprivileged` containers measurably reduces runtime container attack surface (`TD-002`).

## Advantages

- Strict network segmentation (Postgres/Redis unexposed to host in prod compose) and least-privilege non-root container UIDs.
- Same-origin Nginx reverse proxy eliminates cross-origin credential complexities in production deployments and verified end-to-end via `node scripts/smoke-docker.mjs --local-nginx`.

## Disadvantages

- Scaling beyond one backend node remains blocked until `@socket.io/redis-adapter` + document-affinity routing/leases + Redis Throttler storage (`TD-004`, `TD-005`) are implemented.
- Local Windows Docker Engine proxy (`http.docker.internal:3128`) currently fails TLS verification (`auth.docker.io` x509) when pulling uncached `node:22-alpine` / `nginx-unprivileged:1.27-alpine` (`TD-009`), leaving **full Docker deployment unverified** until built and executed cleanly on Linux CI (`ci.yml`) or a host with Docker Hub CA trust.

## Trade-offs

Trades horizontal stateless backend elasticity for strict single-writer `Y.Doc` consistency, simpler deployment, and hardened single-node runtime isolation.

## Consequences

- Deployments must run `backend` at `replicas: 1` behind Nginx (`docker-compose.prod.yml`).
- Production `docker-compose.prod.yml` defaults `COOKIE_SECURE=true` and `SWAGGER_ENABLED=false`; pair it with `-f docker-compose.prod.local.yml` only for plain HTTP `localhost:8080` smoke verification.

## Conditions Under Which This Decision Should Be Reconsidered

When active concurrent documents or WebSocket connections exceed single-process Node memory/event-loop capacity, triggering implementation of `@socket.io/redis-adapter`, consistent document-affinity routing or lease-locked Y.Doc workers, and Redis Throttler storage.
