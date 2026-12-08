# ADR-007: Durable Document Persistence & Acknowledgment Contract

- **Status:** Accepted & Verified (Phase 2)
- **Date:** 2026-12-08

## Context and Problem

When multiple users edit a document simultaneously, acknowledged edits must survive backend crashes and container restarts without silently claiming success when PostgreSQL is unavailable.

## Available Alternatives

1. **Persist-Before-Acknowledge (`document_updates` append in PostgreSQL -> apply to `room.doc` -> broadcast -> emit `document:update-ack`)**
2. **In-memory `Y.Doc` with periodic debounced snapshot flush (write-behind)**
3. **Full snapshot overwrite on every keystroke**

## Selected Solution

Persist-before-acknowledge: every non-duplicate incremental binary Yjs update is validated (`Y.decodeUpdate`), serialized through a bounded per-room queue (`MAX_ROOM_PERSIST_QUEUE_DEPTH = 200`), committed to PostgreSQL `document_updates` (alongside extracted `plain_text`), and only then applied to `room.doc`, broadcast to peers, and acknowledged with `document:update-ack { persisted: true }`.

## Reason for Selection

- Write-behind debouncing risks silent loss of acknowledged edits if the backend restarts between keystrokes.
- Full-document rewrites on every edit amplify write I/O (`O(docSize)` per edit). Append-only incremental `document_updates` are `O(editSize)`.

## Advantages

- Zero silent data loss: failed PostgreSQL writes emit `document:error` (`PERSISTENCE_FAILED`) without emitting `document:update-ack`, and do not mutate `room.doc`.
- Server restarts reconstruct exact state by replaying `documents.yjs_state` + ordered `document_updates`.

## Disadvantages

- Higher per-edit database write latency compared to pure in-memory batching (~5–15 ms on local PostgreSQL).

## Trade-offs

Trades a few milliseconds of DB commit latency per edit for strict durability and truthful UI save indicators (`Saving...` -> `Saved` / `Save failed`).

## Consequences

- `DocumentUpdate` table requires periodic compaction (`ADR-008`) to bound replay time and row growth.

## Conditions Under Which This Decision Should Be Reconsidered

If ultra-high-frequency keystroke workloads exceed PostgreSQL row insert capacity, warranting Redis Streams WAL with explicit durability tiers.
