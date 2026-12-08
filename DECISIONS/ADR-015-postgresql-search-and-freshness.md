# ADR-015: PostgreSQL Full-Text Search, Trigram Fallback, and Immediate Freshness

- **Status:** Accepted & Verified (Phase 3)
- **Date:** 2026-12-08

## Context and Problem

SyncSpace requires workspace-wide search across documents (titles and live collaborative text), Kanban boards, and tasks (titles, descriptions, and labels) while enforcing strict tenant isolation (`workspaceId`), hiding archived items, staying within the zero-additional-infrastructure constraint, and reflecting recent Yjs document edits rapidly.

## Available Alternatives

1. **PostgreSQL Full-Text Search (`plainto_tsquery('english', ...)` + `ts_rank_cd` + `ts_headline`) with GIN FTS + `pg_trgm` trigram fallback and synchronous `documents.plainText` updates**
2. **External search engine (Elasticsearch / OpenSearch / Meilisearch)**
3. **Asynchronous cron/queue-based `plainText` indexing decoupled from Yjs persistence**

## Selected Solution

1. **Zero-Infrastructure PostgreSQL Search (`SearchModule`):** Uses parameterized Prisma `$queryRaw` queries with `to_tsvector('english', ...)` + `plainto_tsquery('english', $q)`, ranked via `ts_rank_cd`, snippet generation via `ts_headline(..., 'StartSel="", StopSel=""')`, and typo/prefix matching via `pg_trgm` (`CREATE EXTENSION IF NOT EXISTS pg_trgm`, `gin_trgm_ops` indexes, `similarity()`, and `ILIKE`).
2. **Immediate Post-Edit Freshness:** Because `DocumentPersistenceService.appendUpdate` already updates `documents.plain_text` synchronously inside the same PostgreSQL transaction that commits each Yjs binary update, committed edits become searchable immediately with zero background indexing lag.
3. **Strict Tenant & Lifecycle Isolation:** Queries enforce `workspace_id = $workspaceId` (after verifying `WorkspaceMember` access) and filter out `archived_at IS NOT NULL` items.

## Reason for Selection

PostgreSQL FTS + `pg_trgm` delivers ranked, highlighted, workspace-isolated search with ACID consistency and zero extra operational services or budget, and reuses Phase 2's synchronous `plain_text` persistence for immediate search freshness.

## Advantages

- Zero sync lag or drift between PostgreSQL source-of-truth records and a separate search cluster (`10/10` immediate hits in benchmark, `51.30 ms` p50 end-to-end WS edit -> `/search`).
- Prefix and fuzzy typo matching alongside stemmed English FTS.
- Tenant isolation guaranteed directly in SQL predicates.

## Disadvantages

- Measured Phase 3 scaling benchmarks (`scripts/benchmark-phase3.mjs`) show `OR`-combined `plainto_tsquery` + `ILIKE` + `similarity()` queries degrade from `26.47 ms` p50 (200 items) to `142.06 ms` p50 (1,500 items), tracked as `TD-008` for Phase 4 query-plan optimization.

## Trade-offs

Trades web-scale inverted-index horizontal sharding (unneeded at workspace scale) for transactional consistency, zero added infrastructure, and sub-60 ms latency up through 1,000 items.

## Consequences

- Migration `20261208180000_add_phase3_productivity_features` installs `pg_trgm` and adds GIN FTS and trigram indexes across `documents`, `boards`, and `tasks`.
- Phase 4 can optimize `TD-008` via persisted `tsvector` generated columns and staged FTS-first / trigram-fallback execution without changing the API contract.

## Conditions Under Which This Decision Should Be Reconsidered

If workspace datasets grow past tens of thousands of long documents where PostgreSQL FTS + generated `tsvector` query tuning exceeds latency SLOs, or if cross-language tokenization/semantic ranking becomes a formal requirement.
