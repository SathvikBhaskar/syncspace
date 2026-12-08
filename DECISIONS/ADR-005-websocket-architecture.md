# ADR-005: Real-Time WebSocket & Presence Architecture

- **Status:** Accepted
- **Date:** 2026-12-08

## Context and Problem

SyncSpace must synchronize binary Yjs document updates, ephemeral cursor awareness, workspace presence indicators, Kanban updates, and live notifications with low latency while strictly enforcing workspace RBAC and surviving multi-tab / reconnect scenarios.

## Available Alternatives

1. **NestJS `@WebSocketGateway` with Socket.IO + Redis presence/pub-sub**
2. **Raw `ws` WebSocket server (e.g., `y-websocket` standalone)**
3. **HTTP Server-Sent Events (SSE) + REST POST**

## Selected Solution

Socket.IO integrated into NestJS via `@nestjs/platform-socket.io`, backed by Redis for room presence tracking and optional Redis Streams/Pub-Sub adapter for multi-instance scaling.

## Reason for Selection

- SSE is unidirectional and ill-suited for high-frequency bidirectional CRDT updates and cursor awareness.
- A standalone `y-websocket` process separates authentication, Prisma workspace RBAC, Kanban events, and notifications into a second server.
- Hosting Socket.IO inside NestJS allows sharing the exact same JWT verification, Prisma service, RBAC authorization logic, and Redis client across HTTP and WebSocket transports.

## Advantages

- Unified NestJS DI container for auth, workspace permissions, Yjs persistence, Kanban broadcasts, and notifications.
- Built-in Socket.IO rooms (`doc:<id>`, `workspace:<id>`, `user:<id>`), automatic reconnection with exponential backoff, and binary `Buffer`/`Uint8Array` frame support.
- Clean path to horizontal scaling via `@socket.io/redis-adapter`.

## Disadvantages

- Socket.IO adds a lightweight framing protocol over WebSockets compared to raw `ws`, requiring the matching `socket.io-client` on the frontend.
- Must implement custom Yjs sync/awareness event handlers (`doc:join`, `doc:sync-state`, `doc:update`, `doc:awareness`) carefully to stay idempotent and preserve authorization checks.

## Trade-offs

Trades raw `y-websocket` plug-and-play simplicity for deep integration with NestJS RBAC, multi-feature real-time events (Kanban + notifications + docs), and single-backend deployment.

## Consequences

- Custom Yjs Socket.IO provider wrapper on the frontend (`YjsSocketProvider`) must cleanly handle initial sync, incremental updates, awareness cleanup on unmount/disconnect, and reconnect resync.
- Every `doc:update` event checks that the authenticated socket still holds `EDITOR`+ role in the document's workspace.
- See [ADR-006](ADR-006-websocket-sync-protocol.md) through [ADR-010](ADR-010-version-restoration-semantics.md) for the exact Phase 2 `/collaboration` event contract (`document:join`, `document:sync-response`, `document:update`, `presence:update`), durability, compaction, and generation-isolation specifications.

## Conditions Under Which This Decision Should Be Reconsidered

If collaborative document traffic scales independently of the REST API and warrants extracting a dedicated stateless/sharded WebSocket microservice.
