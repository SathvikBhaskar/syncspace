# ADR-011: Kanban Ordering and Transactional Task Concurrency Control

- **Status:** Accepted & Verified (Phase 3)
- **Date:** 2026-12-08

## Context and Problem

Kanban boards allow multiple teammates to drag, reorder, create, and update tasks concurrently across columns. Naive approaches (dense integer `0, 1, 2...` renumbering on every drag, trusting client-supplied timestamps, or updating tasks outside row-locked transactions) create position collisions, AB/BA database deadlocks during opposite-direction cross-column moves, and silent lost-update anomalies when two editors modify the same task concurrently.

## Available Alternatives

1. **Gapped integer positioning (`POSITION_STEP = 1024`) + deterministic `FOR UPDATE` column row locks + `Task.version` optimistic concurrency**
2. **Dense `0..N` integer positions with whole-column rewrites on every move**
3. **Lexicographic / fractional string keys (e.g., LexoRank) without column row locks**
4. **Unchecked last-write-wins updates**

## Selected Solution

1. **Gapped Integer Positioning:** New tasks and rebalanced columns space positions by `POSITION_STEP = 1024`. Moves compute the integer midpoint between adjacent target-column neighbors; whenever an insertion gap becomes `<= 1`, only that column is deterministically compacted/rebalanced (`1024, 2048, ...`) inside the move transaction.
2. **Deterministic Column Row Locking & Live RBAC:** `BoardsService` (`moveTask` and column/task mutations) runs inside `prisma.$transaction`, locking involved `board_columns` rows in ascending `id` order (`SELECT id FROM "board_columns" WHERE id IN (...) ORDER BY id ASC FOR UPDATE`) to eliminate AB/BA deadlocks, and re-verifies live `WorkspaceMember` `CONTENT_WRITE` permission before mutating state.
3. **Optimistic Version Checks & Explicit Completion State:** `Task` maintains `version Int @default(1)` and `completedAt DateTime?`. Passing `expectedVersion` causes stale writes to fail cleanly with HTTP `409 Conflict` including `latestTask` (propagated via `AllExceptionsFilter`) so the client can reconcile without silent overwrites.

## Reason for Selection

Gapped integers avoid floating-point drift and multi-column string-rank complexity while keeping single-move writes to one row in the common case. Sorting `board_columns` lock targets prevents cyclic lock waits, and combining pessimistic column locks for ordering invariants with optimistic `expectedVersion` guards prevents both position collisions and lost field edits.

## Advantages

- Deterministic ordering with zero duplicate column positions under concurrent moves.
- Immune to opposite-direction cross-column move deadlocks.
- Explicit `409 Conflict` feedback with fresh `latestTask` payload for optimistic UI reconciliation.
- Completion status (`completedAt`) stays accurate even when columns are custom-named or reordered.

## Disadvantages

- Frequent repeated insertions into the exact same slot trigger occasional full-column integer rebalances.
- Callers expecting automatic field-level merge instead of conflict rejection must reload and retry on `409`.

## Trade-offs

Trades occasional single-column integer reindexing (`gap <= 1`) for simple integer SQL indexing (`@@index([columnId, position])`) and deterministic lock-ordered concurrency guarantees.

## Consequences

- `Task` schema includes `boardId`, `position`, `version`, `completedAt`, `labels`, and `archivedAt` (`20261208180000_add_phase3_productivity_features`).
- `BoardDetailPage` handles move errors/conflicts by rolling back optimistic state and resynchronizing from the server.

## Conditions Under Which This Decision Should Be Reconsidered

If individual Kanban columns routinely exceed thousands of high-frequency concurrent insertions per minute where rebalancing even a single column becomes measurably expensive, migrate positioning to arbitrary-precision fractional string keys while retaining column locks or serializable order validation.
