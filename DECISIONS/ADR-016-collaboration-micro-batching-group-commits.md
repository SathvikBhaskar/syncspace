# ADR-016: Bounded Micro-Batching & Group Commits for Collaborative Document Persistence

- **Status:** Accepted & Verified (Phase 4)
- **Date:** 2026-12-09

## Context and Problem

Phase 2 and reproduced Phase 4 baseline profiling (`scripts/profile-collab.mjs`) demonstrated that persisting every incoming Yjs binary update in an individual PostgreSQL transaction (`COLLAB_PERSIST_MODE=sequential`) creates severe queueing bottlenecks under concurrent editing bursts. Across `50` simultaneous editors (`100` edits), `204` per-update PostgreSQL auth queries (`5,896.68 ms` total) and `102` serialized database transactions (`833.47 ms` DB write time) caused median server handler wait to hit `912.25 ms` (queue wait `846.47 ms` p50), even though CPU payload validation, `Y.applyUpdate`, and plain-text extraction took `< 2 ms` per update.

## Available Alternatives

1. **Bounded per-document micro-batching & transactional group commits (`COLLAB_BATCH_WINDOW_MS=2`, `COLLAB_BATCH_MAX_SIZE=64`, default `batched`) with isolated `previewDoc` validation and single-SQL batch authorization**
2. **Keep individual per-update sequential PostgreSQL transactions (`sequential`)**
3. **Fire-and-forget memory updates with asynchronous background flush (acknowledging peers before DB persistence)**

## Selected Solution

1. **Bounded Micro-Batch Queue & Group Commit (`DocumentRoomManager` / `DocumentPersistenceService`):** Incoming valid updates are queued into a bounded `pendingBatch` queue (cap `200`) and flushed on the earlier of `2 ms` timer expiry or `64` queued updates (configured via 16-point parameter sweep in `scripts/benchmark-phase4-collab.mjs`).
2. **Single-SQL Batch Authorization (`CollaborationAuthService.getBatchCommitAuthState`):** Validates live `WorkspaceMember` (`CONTENT_WRITE`) and unarchived document status for all unique batch authors in a single SQL `JOIN` rather than per-update lookups.
3. **Isolated Preview Staging & Durability Before Ack:** `DocumentRoomManager` clones the authoritative `room.doc` into an ephemeral `previewDoc` before applying batch updates sequentially so invalid updates reject individually without contaminating live room state or aborting sibling batch items. `appendUpdatesBatch` writes all accepted rows via `createManyAndReturn` in a single `prisma.$transaction`, acquires `SELECT ... FOR UPDATE` row locks during compaction and restoration, and advances `room.doc`, emits `document:update-ack`, and broadcasts `document:update` only after durable commit succeeds. On DB error, `room.doc` remains clean and the room is evicted (`PERSISTENCE_FAILED`).
4. **Debounced Serialized Compaction & Shutdown Flush:** Compaction runs debounced (`200 ms`, immediate above `4x` threshold) serialized via `compactionPromise` so `restoreVersion` waits cleanly; `onModuleDestroy` flushes pending batches before shutdown.

## Reason for Selection

Alternative 3 weakens durability guarantees and risks silently losing acknowledged edits on crash. Alternative 1 preserves strict **durability before acknowledgment** while amortizing PostgreSQL commit/fsync and RBAC query overhead by `~90%`. Selecting `2 ms / 64` (preserving `COLLAB_PERSIST_MODE=sequential` behind config for regression/benchmark comparability) minimized low-concurrency timer wait while sustaining full batching under bursts.

## Advantages

- Reduces 50-editor sequential DB transactions by `90.4%` across the full 5-tier suite (`239 -> 23`) and `89.6%` (`684 -> 71`) across sustained 10-editor workloads.
- Cuts server `ackLatencyMs` p50 by `90.8%` (`364.13 ms -> 33.63 ms`) across the 5-tier suite and client 10-editor sustained `10/s` (`400` edits) p50 by `94.0%` (`642.22 ms -> 38.59 ms`).
- Preserves `100%` CRDT convergence, `0` lost acknowledged updates, and live permission revocation inside the transaction linearization boundary.

## Disadvantages

- Adds a fixed `2 ms` window overhead for tiny `2`-editor workloads (`10.88 ms -> 29.46 ms` client p50 in 3-rep comparison).
- Under 50 simultaneous writers sharing one local Node host event loop, client-observed loopback p50 (`258.20 ms` across 3 reps; `111.08 ms` single sweep) still reflects single-process Socket.IO broadcast/client `Y.Doc` scheduling overhead above server persistence time (`28.24–33.63 ms`).

## Trade-offs

Trades ~2 ms best-case latency on 1–2 writer idle intervals and slightly more complex staging/eviction code for an order-of-magnitude reduction in PostgreSQL transaction contention under real team bursts without sacrificing ACID durability.

## Consequences

- `DocumentRoomManager`, `DocumentPersistenceService`, `CollaborationAuthService`, `CollaborationEventsService`, `AuthService`, `UsersService`, and `DocumentsService` enforce batch-safe RBAC, `logoutAll` revocation, and `restoreVersion` fencing (`ADR-010`).

## Conditions Under Which This Decision Should Be Reconsidered

If SyncSpace adopts out-of-process log streaming (e.g., Kafka/NATS) or multi-node collaborative sharding (`TD-005`), requiring distributed write-ahead sequencing outside a single NestJS process memory space.
