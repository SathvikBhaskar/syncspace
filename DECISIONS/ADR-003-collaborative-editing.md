# ADR-003: Collaborative Editing Engine (Yjs CRDT + Tiptap)

- **Status:** Accepted
- **Date:** 2026-12-08

## Context and Problem

SyncSpace's core requirement is simultaneous multi-user rich-text editing where concurrent edits converge without overwriting each other, live cursors appear in real time, and clients that temporarily disconnect can resynchronize cleanly.

## Available Alternatives

1. **Yjs (CRDT) + Tiptap (`@tiptap/extension-collaboration` & `@tiptap/extension-collaboration-cursor`)**
2. **Operational Transformation (OT), e.g., ShareDB**
3. **Last-Write-Wins (LWW) JSON snapshots over WebSockets**

## Selected Solution

Yjs CRDT for conflict-free document state & awareness synchronization, bound to Tiptap (ProseMirror) on the frontend and persisted as binary updates/snapshots in PostgreSQL.

## Reason for Selection

- LWW overwrites concurrent edits and fails the core requirement.
- OT requires a central transformation server for every operation order and breaks down under offline/disconnected client edits.
- Yjs mathematically guarantees eventual consistency across arbitrary merge orders, supports binary encoding (`Uint8Array`) with compact diffs, provides built-in `Awareness` for cursors/presence, and integrates natively with Tiptap/ProseMirror via `y-prosemirror`.

## Advantages

- Strong eventual consistency without complex server-side OT transformation matrices.
- Natural support for offline buffering and reconnection state-vector sync (`Y.encodeStateVector` / `Y.encodeStateAsUpdate`).
- Clean separation between persisted document content (`Y.Doc`) and ephemeral cursor state (`Awareness`).

## Disadvantages

- Yjs document history grows over time unless periodically compacted into fresh snapshots.
- Restoring an older version in a live collaborative session cannot naively overwrite the `Y.Doc` binary blob without breaking connected clients' CRDT clocks; restoration must apply a ProseMirror/Yjs transaction or coordinated document reset.

## Trade-offs

Trades raw storage overhead of CRDT tombstones/metadata for deterministic conflict-free convergence and clean offline/reconnect behavior.

## Consequences

- Backend stores initial/compacted Yjs state plus incremental binary updates (`Document` + `DocumentUpdate` / `DocumentVersion`) and enforces authorization before applying or broadcasting any update.
- Version restoration must be explicitly designed and tested against active collaborative clients.

## Conditions Under Which This Decision Should Be Reconsidered

If document sizes regularly exceed tens of megabytes of dense edit history where in-memory server-side `Y.Doc` hydration requires sharded worker processes (e.g., dedicated Hocuspocus-style worker tier).
