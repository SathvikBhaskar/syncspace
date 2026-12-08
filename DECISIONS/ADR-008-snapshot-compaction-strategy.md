# ADR-008: Snapshot & Compaction Strategy for `document_updates`

- **Status:** Accepted & Verified (Phase 2)
- **Date:** 2026-12-08

## Context and Problem

Appending every incremental Yjs update to `document_updates` indefinitely increases storage and slows document loading (`loadDocumentState`) over time. Compacting old updates must never drop concurrent updates written while compaction runs.

## Available Alternatives

1. **Threshold-triggered atomic watermark compaction (`id <= maxId`) using `Y.mergeUpdates`**
2. **Truncating all `document_updates` rows after reading snapshot**
3. **Never compacting incremental updates**

## Selected Solution

Trigger `compactUpdates` when uncompacted updates reach `COMPACTION_UPDATE_THRESHOLD = 50`. Inside `prisma.$transaction`, read `documents.yjs_state` and ordered `document_updates`, record `maxId = updates[last].id`, merge via `Y.mergeUpdates`, update `documents.yjs_state` + `plain_text`, and delete strictly `WHERE document_id = $1 AND id <= maxId`.

## Reason for Selection

Deleting strictly `id <= maxId` ensures any concurrent update committed with `id > maxId` is never deleted before being folded into `yjs_state`.

## Advantages

- Bounds `document_updates` row count and keeps document load times fast.
- Preserves concurrent edits deterministically.

## Disadvantages

- Compaction briefly holds a transaction on the document's `documents` row.

## Trade-offs

Trades periodic `Y.mergeUpdates` CPU work every 50 updates for bounded replay latency and compact storage.

## Consequences

- `DocumentPersistenceService.compactUpdates` runs automatically in background after threshold and can also be invoked explicitly in maintenance/tests.

## Conditions Under Which This Decision Should Be Reconsidered

If documents accumulate very large CRDT tombstone histories requiring periodic Yjs GC (`gc: true` compaction) or separate object storage.
