# ADR-002: Database Selection and ORM (PostgreSQL + Prisma)

- **Status:** Accepted
- **Date:** 2026-12-08

## Context and Problem

SyncSpace manages strongly relational multi-tenant data (users, workspaces, memberships with roles, invitations, documents, document versions, Kanban boards/columns/tasks, comments, notifications, activity logs) alongside binary CRDT state blobs (`bytea`). We need ACID transactions, strict foreign-key integrity, efficient indexing, and type-safe database access in NestJS.

## Available Alternatives

1. **PostgreSQL 16 + Prisma ORM**
2. **PostgreSQL + TypeORM / Drizzle**
3. **MongoDB (document store)**

## Selected Solution

PostgreSQL 16 with Prisma ORM, paired with Redis for ephemeral presence/caching.

## Reason for Selection

- Relational integrity and ACID transactions are critical for multi-tenant RBAC, atomic refresh-token rotation, invitation acceptance, and Kanban card ordering.
- PostgreSQL natively supports `BYTEA` for compact Yjs binary state/update storage, `GIN`/full-text indexing for search, and rich composite indexes for tenant-scoped queries.
- Prisma generates strict TypeScript types directly from `schema.prisma` and manages reproducible SQL migrations.

## Advantages

- Strong schema-level constraints prevent orphaned workspace records or inconsistent task states.
- Clean `$transaction` API in NestJS services.
- Reproducible migrations via `prisma migrate`.

## Disadvantages

- Prisma client adds build-time code generation (`prisma generate`).
- Complex custom queries (e.g., full-text search ranking) may occasionally use `$queryRaw` with parameterized SQL.

## Trade-offs

Trades schema-less flexibility for strict relational guarantees, predictable migrations, and end-to-end TypeScript safety.

## Consequences

- Every schema modification requires a Prisma migration and an update to `DATABASE_DESIGN.md`.
- Local development requires PostgreSQL (provided via Docker Compose).

## Conditions Under Which This Decision Should Be Reconsidered

If write throughput on individual Yjs incremental updates outgrows relational row inserts even after batching/compaction, requiring an append-only log store or Redis Streams write-behind buffer.
