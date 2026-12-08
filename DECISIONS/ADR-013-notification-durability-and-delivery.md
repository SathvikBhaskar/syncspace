# ADR-013: Transactional Notification Durability and Delivery

- **Status:** Accepted & Verified (Phase 3)
- **Date:** 2026-12-08

## Context and Problem

Notifications for task assignments, task updates, mentions, comment replies, and workspace role changes must survive server restarts and offline periods, avoid creating duplicates when retried or triggered repeatedly, avoid aborting outer PostgreSQL transactions on duplicate-key conflicts, and prevent leaking restricted workspace titles to removed members.

## Available Alternatives

1. **In-transaction PostgreSQL persistence via `createMany({ skipDuplicates: true })` + `dedupeKey` + post-commit Socket.IO `user:<userId>` push + live membership read filtering**
2. **Fire-and-forget Redis Pub/Sub / WebSocket-only ephemeral alerts**
3. **Outbox table + background worker polling**

## Selected Solution

1. **Transactional Persistence with Safe Deduplication:** `NotificationsService.createInTransaction` writes notifications inside the same `prisma.$transaction` as the triggering mutation (task assign/update, comment mention/reply, role change) using `createMany({ skipDuplicates: true })` on unique `dedupeKey`.
2. **Post-Commit Real-Time Push:** After the transaction succeeds, callers emit committed events via `CollaborationEventsService` (`notification.created`, `notification.read`, `notification.read_all`), pushing live Socket.IO updates to `user:<userId>`.
3. **Live Workspace-Isolation Read Filter:** Listing and unread-count queries enforce `workspace.members.some({ userId })`, immediately hiding notifications belonging to workspaces from which a user has been removed.

## Reason for Selection

Writing inside the triggering transaction guarantees no committed mutation silently loses its notification, while `createMany({ skipDuplicates: true })` emits PostgreSQL `INSERT ... ON CONFLICT DO NOTHING` so idempotent duplicate `dedupeKey` collisions never put the active SQL transaction into an aborted `25P02` state.

## Advantages

- Offline users receive missed notifications on next login (`GET /notifications` & unread badge).
- Idempotent `dedupeKey` prevents duplicate rows without breaking atomic transactions.
- Cross-tab read/read-all state stays synchronized via `user:<userId>` Socket.IO events.
- Removed members immediately lose visibility of removed workspace notifications.

## Disadvantages

- Increases write volume slightly on transactional task/comment endpoints.
- Multi-workspace users with very high mention rates may eventually require notification retention/archival policies.

## Trade-offs

Trades synchronous transactional insert latency (~30 ms p50 for mention+comment+notification persistence combined) for strict durability and zero dual-write drift between PostgreSQL and notifications, without requiring extra background queue infrastructure (`₹0` / minimal stack).

## Consequences

- `Notification` schema includes `dedupeKey` and structured `metadata` (`20261208180000_add_phase3_productivity_features`).
- Endpoints expose `/notifications`, `/notifications/unread-count`, `/notifications/:id/read`, and `/notifications/read-all`.

## Conditions Under Which This Decision Should Be Reconsidered

If notification fan-out targets thousands of recipients per workspace event (e.g., `@workspace` broadcasts), decouple bulk recipient expansion to an asynchronous durable outbox/worker pipeline.
