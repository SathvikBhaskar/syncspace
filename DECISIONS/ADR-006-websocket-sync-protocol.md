# ADR-006: Authenticated Socket.IO Synchronization Protocol

- **Status:** Accepted & Verified (Phase 2)
- **Date:** 2026-12-08

## Context and Problem

SyncSpace requires bidirectional real-time synchronization for Yjs binary updates, state-vector sync diffs, cursor awareness, live role downgrades, and version restoration events across authenticated workspace members—while rejecting unauthenticated sockets, forged origins, and stale authorization claims immediately.

## Available Alternatives

1. **Authenticated Socket.IO `/collaboration` namespace with explicit `server.use` handshake middleware and typed events (`document:join`, `document:sync-response`, `document:update`, `document:update-ack`, `document:error`, `presence:*`)**
2. **Standalone `y-websocket` server bypassing NestJS RBAC**
3. **Unauthenticated Socket.IO connection with post-connect auth event**

## Selected Solution

Socket.IO `/collaboration` namespace inside NestJS (`CollaborationGateway`), authenticating origin and Bearer JWT inside `afterInit` `server.use(...)` middleware before `connect` is emitted, and revalidating live PostgreSQL `workspace_members` roles on room joins, `document:update` writes, and membership-change events.

## Reason for Selection

- `async handleConnection` caused a race where clients emitted `document:join` before async DB user verification finished (`ISS-004`). Authenticating in `server.use` ensures `connect` fires only after session context is ready.
- Hosting inside NestJS shares `JwtService`, `PrismaService`, `PresenceService`, and `CollaborationEventsService` cleanly.

## Advantages

- Immediate handshake rejection (`AUTH_REQUIRED` / `ORIGIN_FORBIDDEN`) for unauthorized clients.
- Clear distinction between transport receipt, authorization, and durable PostgreSQL persistence (`document:update-ack` emitted only after DB commit).
- Real-time propagation of `document:role-updated` and `document:access-revoked` to active sessions.

## Disadvantages

- Uses a custom SyncSpace event envelope around standard Yjs binary updates rather than `y-websocket`'s opaque frame format.

## Trade-offs

Trades `y-websocket` zero-code simplicity for per-event authorization, explicit durability acks, rate limiting, and unified NestJS DI.

## Consequences

- Frontend uses `YjsSocketProvider` (`frontend/src/lib/yjs-socket-provider.ts`) bound to `Y.Doc` and `Awareness`.

## Conditions Under Which This Decision Should Be Reconsidered

If collaborative editing throughput grows beyond a single NestJS instance, requiring `@socket.io/redis-adapter` or extracting a sharded collaboration worker service.
