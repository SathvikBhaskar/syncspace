# ADR-012: Real-Time Kanban Synchronization via Socket.IO Rooms

- **Status:** Accepted & Verified (Phase 3)
- **Date:** 2026-12-08

## Context and Problem

Kanban boards must reflect task moves, edits, column changes, and comment updates across teammates without requiring manual page refreshes, while respecting live workspace RBAC and avoiding a second competing WebSocket connection lifecycle alongside the existing document collaboration gateway.

## Available Alternatives

1. **Extend existing `CollaborationGateway` with authenticated `board:<boardId>` and `user:<userId>` rooms and commit-triggered `board:event` broadcasts**
2. **Stand up a separate Socket.IO namespace/server for Kanban**
3. **Short-interval HTTP polling from the frontend**

## Selected Solution

Extend `CollaborationGateway` and `CollaborationAuthService` (verified JWT handshake):
1. On client connection, sockets join `user:<userId>` automatically.
2. `board:join` validates active `WorkspaceMember` membership for the target board's workspace before joining `board:<boardId>`; unauthorized or cross-workspace joins fail and emit errors without joining the room.
3. `BoardsModule`, `CommentsModule`, and `WorkspacesModule` emit domain events (`board.changed`, `comment.changed`, `notification.created/read/read_all`, member role/removal updates) through `CollaborationEventsService` **after** database transactions commit (`emitCommitted`), broadcasting `board:event`, `board:role-updated`, `board:access-revoked`, and `notification:*` events.
4. Frontend `WorkspaceSocketClient` (`frontend/src/lib/workspace-socket.ts`) connects with `forceNew: true` and triggers state resync on reconnect.

## Reason for Selection

Reusing the authenticated `CollaborationGateway` and existing `CollaborationEventsService` enforces one consistent JWT/RBAC security boundary across documents, boards, comments, and notifications without adding polling load or duplicate WebSocket infrastructure.

## Advantages

- Post-commit emission ensures peers never receive notifications or board events for rolled-back transactions.
- Live membership revocation (`board:access-revoked`) and role updates (`board:role-updated`) propagate immediately to active board viewers.
- Reconnect handler resynchronizes missed board state cleanly.

## Disadvantages

- Single-node in-memory Socket.IO rooms (`TD-005`) assume one backend instance until a Redis adapter is added in Phase 4.
- Board changes broadcast coarse-grained board/task sync payloads rather than Yjs CRDT deltas.

## Trade-offs

Trades single-node room fan-out simplicity and REST-authoritative writes + WS push invalidation/updates for transactional SQL invariants on column/task moves (which CRDTs cannot enforce safely for cross-column ordering and single-assignee rules).

## Consequences

- Frontend maintains dedicated `WorkspaceSocketClient` (`board:join`, `board:leave`, `board:event`, `notification:new/read/read_all`).
- Reconnecting clients automatically re-fetch authoritative REST board state if events were missed while offline.

## Conditions Under Which This Decision Should Be Reconsidered

When horizontal backend scaling across multiple NestJS nodes is introduced (addressed by adding the Socket.IO Redis adapter in Phase 4 / `TD-005`).
