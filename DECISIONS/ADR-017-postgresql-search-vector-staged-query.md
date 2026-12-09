# ADR-017: Stored Generated `search_vector` Columns and Staged FTS + Conditional Trigram Search

- **Status:** Accepted & Verified (Phase 4)
- **Date:** 2026-12-09

## Context and Problem

Phase 3 search combined `to_tsvector('english', ...)` / `plainto_tsquery`, `ts_rank_cd`, `ts_headline`, `ILIKE`, and `pg_trgm` `similarity()` inside a single `OR`-predicated `$queryRaw` query (`ADR-015`). Profiling with `EXPLAIN (ANALYZE, BUFFERS)` (`scripts/profile-search.mjs`) confirmed PostgreSQL fell back to `Seq Scan`, recomputing `to_tsvector`, `similarity()`, and `ts_headline` for filtered rows (`71.47 ms` execution at `1,500` items; `157.84 ms` at `5,000` items) and scaling end-to-end latency to `155.17 ms` p50 at `1,500` items (`benchmark-phase3.mjs` reproduction).

## Available Alternatives

1. **Stored generated weighted `tsvector` (`search_vector`) + GIN indexes + staged FTS InitPlan query (`plainto_tsquery` / `buildSafePrefixTsQuery`) with conditional `pg_trgm` `%` / `ILIKE` fallback and deferred `ts_headline`**
2. **Dedicated external search engine (Elasticsearch / Meilisearch)**
3. **Materialized views refreshed via background cron**

## Selected Solution

1. **Schema & Migration (`20261209000000_phase4_search_optimization`):** Added `STORED` generated weighted `tsvector` columns (`search_vector`, weight `A` title/name + weight `B` plainText/description) with GIN indexes (`documents_search_vector_gin_idx`, `boards_search_vector_gin_idx`, `tasks_search_vector_gin_idx`) across `documents`, `boards`, and `tasks`.
2. **Staged Execution (`SearchService`, `SEARCH_MODE=optimized|legacy`):**
   - **Stage 1 (FTS + Prefix InitPlan):** Uses scalar subquery `(SELECT tsq FROM fts_query)` instead of `CROSS JOIN` so PostgreSQL resolves the query once as an `InitPlan` compatible with GIN Bitmap Index Scans, filtering strictly by `workspace_id`, archive flags, and `search_vector @@ (SELECT tsq FROM fts_query)`.
   - **Stage 2 (Conditional Fuzzy Fallback):** Only triggers `SET LOCAL pg_trgm.similarity_threshold = 0.25` with indexed `%` trigram and `ILIKE` predicates when Stage 1 produces fewer than `limit` results.
   - **Stage 3 (Deferred Snippet Generation):** Evaluates `ts_headline(..., 'StartSel="", StopSel=""')` solely over the final `<= limit` shortlisted rows.

## Reason for Selection

Preserves PostgreSQL ACID freshness (`10/10` immediate hits post-Yjs commit), zero external infrastructure (`₹0` budget), and exact workspace isolation while eliminating redundant per-row tokenization, trigram computations on exact queries, and unneeded `ts_headline` work.

## Advantages

- Exact Phase 3 script 1,500-item latency dropped **-73.4%** (`155.17 ms -> 41.20 ms` p50, `3.77x`), clearing the `< 50 ms` p50 and `< 100 ms` p95 targets (`80.95 ms` p95).
- Controlled 5,000-item API latency dropped **-55.8%** (`105.84 ms -> 46.81 ms` p50), and `EXPLAIN ANALYZE` query execution fell **-73.3% to -86.2%** (`157.84 ms -> 21.81 ms` prefix).
- Preserves immediate post-edit freshness (`10/10`, `30.50 ms` p50 in `benchmark-phase3.mjs`).

## Disadvantages

- Generated `STORED` `tsvector` columns and GIN indexes consume additional disk/index storage (`documents_search_vector_gin_idx` `1,360 kB`, `tasks_search_vector_gin_idx` `2,104 kB`, `boards_search_vector_gin_idx` `24 kB` in 5k test corpus) and slightly add to insert/update maintenance (`15.96 ms` p50 doc update freshness round-trip).
- Typo queries returning zero FTS hits still pay Stage 2 fallback cost (seen on small 200-item tier: `14.27 -> 24.33 ms`).

## Trade-offs

Trades modest PostgreSQL write/index overhead (`~15 ms` doc write including generated `tsvector`) for `3.77x` faster workspace search reads at `1,500+` items without maintaining a separate search cluster.

## Consequences

- Prisma schema keeps `searchVector` typed as `Unsupported("tsvector")?` ignored on normal ORM writes so PostgreSQL maintains it automatically (`DATABASE_DESIGN.md`).
- Legacy mode remains selectable via `SEARCH_MODE=legacy` for benchmark comparison.

## Conditions Under Which This Decision Should Be Reconsidered

If single workspaces exceed hundreds of thousands of documents/tasks where disk I/O for GIN maintenance or fuzzy scans saturates primary DB CPU, warranting read replicas or dedicated search infrastructure.
