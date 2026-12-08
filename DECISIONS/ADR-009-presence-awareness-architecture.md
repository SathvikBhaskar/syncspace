# ADR-009: Ephemeral Presence & Live Cursor Awareness Architecture

- **Status:** Accepted & Verified (Phase 2)
- **Date:** 2026-12-08

## Context and Problem

Collaborators need to see who is currently viewing/editing a document and where their live cursors/selections are, without writing high-frequency cursor coordinates to PostgreSQL or allowing clients to spoof another user's identity.

## Available Alternatives

1. **Yjs `Awareness` binary updates relayed via Socket.IO + Redis hash (`syncspace:presence:doc:<id>`) with 90s TTL and server-bound authenticated identity**
2. **Storing cursor coordinates in PostgreSQL**
3. **Trusting client-supplied user names in awareness payloads**

## Selected Solution

Store active room participants in Redis (`PresenceService`, `syncspace:presence:doc:<documentId>` keyed by `socketId` with 90s TTL), always populate `{ userId, name, avatarColor, role }` on the server from the verified `socketSessions` context, throttle frontend cursor broadcasts (`~80 ms`), and relay Yjs `Awareness` binary payloads to peers for `@tiptap/extension-collaboration-caret`.

## Reason for Selection

- Redis handles ephemeral sub-millisecond presence reads/writes and auto-expires stale entries if a process dies abruptly.
- Binding identity server-side prevents impersonation (`forged awareness` regression test verifies this).

## Advantages

- Zero PostgreSQL write pressure from cursor movements.
- Clean multi-tab handling (`socketId` key per tab, deduplicated visually by `userId` in collaborator avatar strip).

## Disadvantages

- Presence state is ephemeral by design and clears after 90s inactivity or disconnect.

## Trade-offs

Trades cross-restart persistence of presence (unnecessary for live cursors) for low latency and automatic stale-entry cleanup.

## Consequences

- `PresenceService` degrades gracefully (logs warning) if Redis temporarily hiccups without crashing collaborative text editing.

## Conditions Under Which This Decision Should Be Reconsidered

If global workspace-wide presence ("online in workspace") expands beyond active document rooms and requires dedicated heartbeat pub/sub channels.
