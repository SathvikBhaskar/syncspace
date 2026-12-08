# ADR-010: Generation-Increment Version Restoration Semantics

- **Status:** Accepted & Verified (Phase 2)
- **Date:** 2026-12-08

## Context and Problem

In a CRDT (`Y.Doc`), older deletions/insertions are tracked by logical client clocks. If a backend naively overwrites `documents.yjs_state` with an older snapshot without coordinating active editors, connected clients still holding newer CRDT clocks will re-broadcast or re-merge post-snapshot edits, resurrecting deleted content.

## Available Alternatives

1. **Monotonic `Document.generation` epoch + pre-restore auto-backup + `document:restored` room resync + `STALE_GENERATION` rejection**
2. **Applying an inverse ProseMirror diff transaction inside the active `Y.Doc`**
3. **Deferring version restoration**

## Selected Solution

Add `generation Int @default(1)` to `Document`. When restoring a `DocumentVersion`, `DocumentPersistenceService.restoreVersion` runs an atomic `$transaction`:
1. Saves the current state as an automatic backup `DocumentVersion` (`"Auto-save before restore to vN"`).
2. Increments `documents.generation` (`nextGen = generation + 1`), replaces `yjs_state` and `plain_text` with the target snapshot, and clears `document_updates`.
3. `DocumentRoomManager` swaps the room `Y.Doc` to the restored snapshot at `nextGen`, and `CollaborationGateway` broadcasts `document:restored` to all room sockets.
4. Any client still transmitting an update tagged with `generation < nextGen` is rejected with `STALE_GENERATION`, forcing it to re-sync to the new generation rather than corrupting the restored document.
5. Frontend `DocumentEditorPage` keys `<CollaborativeEditor key="${docId}:${generation}" />` so Tiptap cleanly rebinds to the restored `Y.Doc`.

## Reason for Selection

Incrementing `generation` cleanly fences off pre-restoration CRDT clocks and guarantees deterministic convergence across all connected and reconnecting clients without losing pre-restore work (protected by the automatic backup snapshot).

## Advantages

- Pre-restore work is never lost (auto-saved as a new version).
- Stale offline/in-flight client updates cannot silently re-inject pre-restore text.

## Disadvantages

- Connected clients briefly re-mount the editor instance on restoration.

## Trade-offs

Trades a clean generation fence and brief editor re-mount for ironclad protection against CRDT clock resurrection bugs.

## Consequences

- `Document` schema includes `generation` (migration `20261208170449_add_document_generation_and_archived_at`).

## Conditions Under Which This Decision Should Be Reconsidered

If in-place Yjs diff-application is later desired to preserve active undo stacks across restorations without re-mounting Tiptap.
