import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type SearchEntityFilter = 'all' | 'document' | 'board' | 'task';
export type SearchExecutionMode = 'optimized' | 'legacy';

export interface SearchResultItem {
  id: string;
  type: 'document' | 'board' | 'task';
  workspaceId: string;
  title: string;
  snippet: string;
  score: number;
  updatedAt: Date;
  boardId?: string | null;
  columnName?: string | null;
  priority?: string | null;
  completedAt?: Date | null;
  isArchived: boolean;
}

export interface SearchQueryRow {
  id: string;
  type: 'document' | 'board' | 'task';
  workspaceId: string;
  title: string;
  snippet: string | null;
  score: number;
  updatedAt: Date;
  boardId: string | null;
  columnName: string | null;
  priority: string | null;
  completedAt: Date | null;
  isArchived: boolean;
}

const ENGLISH_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'if', 'in',
  'into', 'is', 'it', 'no', 'not', 'of', 'on', 'or', 'such', 'that', 'the',
  'their', 'then', 'there', 'these', 'they', 'this', 'to', 'was', 'will', 'with',
]);

export function normalizeSearchQuery(rawQuery: string): string {
  let cleaned = '';
  for (let i = 0; i < rawQuery.length; i += 1) {
    const code = rawQuery.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      cleaned += rawQuery[i];
    }
  }
  const trimmed = cleaned.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) {
    throw new BadRequestException('Search query q is required');
  }
  if (trimmed.length > 120) {
    throw new BadRequestException('Search query cannot exceed 120 characters');
  }
  return trimmed;
}

export function buildSafePrefixTsQuery(query: string): string {
  const tokens = (query.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((tok) => tok.length >= 2 && !ENGLISH_STOP_WORDS.has(tok))
    .slice(0, 8);
  if (tokens.length === 0) {
    return '';
  }
  return tokens.map((tok) => `${tok}:*`).join(' & ');
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class SearchService {
  private readonly defaultMode: SearchExecutionMode;

  constructor(private readonly prisma: PrismaService) {
    this.defaultMode =
      process.env.SEARCH_MODE?.trim().toLowerCase() === 'legacy' ? 'legacy' : 'optimized';
  }

  async searchWorkspace(
    workspaceId: string,
    rawQuery: string,
    options: {
      type?: SearchEntityFilter;
      limit?: number;
      offset?: number;
      includeArchived?: boolean;
      mode?: SearchExecutionMode;
    } = {},
  ): Promise<{
    query: string;
    totalReturned: number;
    limit: number;
    offset: number;
    items: SearchResultItem[];
  }> {
    const query = normalizeSearchQuery(rawQuery);
    const type: SearchEntityFilter = options.type ?? 'all';
    if (!['all', 'document', 'board', 'task'].includes(type)) {
      throw new BadRequestException('Invalid search type filter');
    }

    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const offset = Math.min(Math.max(options.offset ?? 0, 0), 1000);
    const includeArchived = Boolean(options.includeArchived);
    const mode = options.mode ?? this.defaultMode;

    if (mode === 'legacy') {
      return this.searchLegacy(workspaceId, query, type, limit, offset, includeArchived);
    }

    return this.searchOptimized(workspaceId, query, type, limit, offset, includeArchived);
  }

  private async searchOptimized(
    workspaceId: string,
    query: string,
    type: SearchEntityFilter,
    limit: number,
    offset: number,
    includeArchived: boolean,
  ) {
    const likePattern = `%${escapeLikePattern(query)}%`;
    const prefixExpr = buildSafePrefixTsQuery(query);
    const includeDocs = type === 'all' || type === 'document';
    const includeBoards = type === 'all' || type === 'board';
    const includeTasks = type === 'all' || type === 'task';

    // Stage 1: Pure GIN-indexed FTS + prefix query on stored `search_vector` columns.
    // `ts_headline` is deferred to the outer query over only the shortlisted LIMIT rows.
    const stage1Parts: Prisma.Sql[] = [];

    if (includeDocs) {
      stage1Parts.push(Prisma.sql`
        SELECT
          d.id::text AS id,
          'document'::text AS type,
          d.workspace_id::text AS "workspaceId",
          d.title AS title,
          coalesce(d.plain_text, '') AS snippet_source,
          (
            ts_rank_cd(d.search_vector, (SELECT tsq FROM fts_query)) * 2.0
            + CASE WHEN d.title ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
          )::double precision AS score,
          d.updated_at AS "updatedAt",
          NULL::text AS "boardId",
          NULL::text AS "columnName",
          NULL::text AS priority,
          NULL::timestamp AS "completedAt",
          d.is_archived AS "isArchived"
        FROM documents d
        WHERE (SELECT tsq FROM fts_query) IS NOT NULL
          AND d.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR d.is_archived = false)
          AND d.search_vector @@ (SELECT tsq FROM fts_query)
      `);
    }

    if (includeBoards) {
      stage1Parts.push(Prisma.sql`
        SELECT
          b.id::text AS id,
          'board'::text AS type,
          b.workspace_id::text AS "workspaceId",
          b.name AS title,
          coalesce(b.description, '') AS snippet_source,
          (
            ts_rank_cd(b.search_vector, (SELECT tsq FROM fts_query)) * 2.0
            + CASE WHEN b.name ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
          )::double precision AS score,
          b.updated_at AS "updatedAt",
          b.id::text AS "boardId",
          NULL::text AS "columnName",
          NULL::text AS priority,
          NULL::timestamp AS "completedAt",
          b.is_archived AS "isArchived"
        FROM boards b
        WHERE (SELECT tsq FROM fts_query) IS NOT NULL
          AND b.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR b.is_archived = false)
          AND b.search_vector @@ (SELECT tsq FROM fts_query)
      `);
    }

    if (includeTasks) {
      stage1Parts.push(Prisma.sql`
        SELECT
          t.id::text AS id,
          'task'::text AS type,
          t.workspace_id::text AS "workspaceId",
          t.title AS title,
          coalesce(t.description, '') AS snippet_source,
          (
            ts_rank_cd(t.search_vector, (SELECT tsq FROM fts_query)) * 2.0
            + CASE WHEN t.title ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
          )::double precision AS score,
          t.updated_at AS "updatedAt",
          t.board_id::text AS "boardId",
          bc.name AS "columnName",
          t.priority::text AS priority,
          t.completed_at AS "completedAt",
          t.is_archived AS "isArchived"
        FROM tasks t
        INNER JOIN boards b ON b.id = t.board_id
        INNER JOIN board_columns bc ON bc.id = t.column_id
        WHERE (SELECT tsq FROM fts_query) IS NOT NULL
          AND t.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR (t.is_archived = false AND b.is_archived = false AND bc.is_archived = false))
          AND t.search_vector @@ (SELECT tsq FROM fts_query)
      `);
    }

    const combinedStage1 = Prisma.join(stage1Parts, ' UNION ALL ');

    // Only execute Stage 1 FTS query if at least a stemmed or prefix token exists;
    // otherwise go straight to Stage 2 trigram/substring fallback.
    const ftsRows = prefixExpr || query.length > 0
      ? await this.prisma.$queryRaw<SearchQueryRow[]>`
          WITH fts_query AS (
            SELECT CASE
              WHEN NULLIF(plainto_tsquery('english', ${query}), ''::tsquery) IS NOT NULL
               AND NULLIF(to_tsquery('english', ${prefixExpr}), ''::tsquery) IS NOT NULL
                THEN plainto_tsquery('english', ${query}) || to_tsquery('english', ${prefixExpr})
              ELSE COALESCE(
                NULLIF(plainto_tsquery('english', ${query}), ''::tsquery),
                NULLIF(to_tsquery('english', ${prefixExpr}), ''::tsquery)
              )
            END AS tsq
          ),
          candidates AS (
            ${combinedStage1}
          ),
          shortlisted AS (
            SELECT * FROM candidates
            ORDER BY score DESC, "updatedAt" DESC
            LIMIT ${limit}
            OFFSET ${offset}
          )
          SELECT
            s.id,
            s.type,
            s."workspaceId",
            s.title,
            CASE
              WHEN s.type IN ('document', 'task') THEN COALESCE(
                NULLIF(
                  ts_headline(
                    'english',
                    s.snippet_source,
                    (SELECT tsq FROM fts_query),
                    'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'
                  ),
                  ''
                ),
                LEFT(s.snippet_source, 140)
              )
              ELSE LEFT(s.snippet_source, 140)
            END AS snippet,
            s.score,
            s."updatedAt",
            s."boardId",
            s."columnName",
            s.priority,
            s."completedAt",
            s."isArchived"
          FROM shortlisted s
          ORDER BY s.score DESC, s."updatedAt" DESC
        `
      : [];

    let finalRows = ftsRows;

    // Stage 2: Conditional trigram (`%` operator) + substring fallback ONLY when Stage 1
    // returns fewer than `limit` rows (e.g., misspellings, stop words, non-stem substrings).
    if (ftsRows.length < limit && offset === 0) {
      const remaining = limit - ftsRows.length;
      const existingKeys = new Set(ftsRows.map((r) => `${r.type}:${r.id}`));
      const fallbackRows = await this.queryTrigramFallback(
        workspaceId,
        query,
        likePattern,
        type,
        remaining + ftsRows.length,
        includeArchived,
      );
      const additions = fallbackRows.filter((r) => !existingKeys.has(`${r.type}:${r.id}`));
      finalRows = [...ftsRows, ...additions].slice(0, limit);
    }

    return this.formatResult(query, limit, offset, finalRows);
  }

  private async queryTrigramFallback(
    workspaceId: string,
    query: string,
    likePattern: string,
    type: SearchEntityFilter,
    limit: number,
    includeArchived: boolean,
  ): Promise<SearchQueryRow[]> {
    const includeDocs = type === 'all' || type === 'document';
    const includeBoards = type === 'all' || type === 'board';
    const includeTasks = type === 'all' || type === 'task';

    const fallbackParts: Prisma.Sql[] = [];

    if (includeDocs) {
      fallbackParts.push(Prisma.sql`
        SELECT
          d.id::text AS id,
          'document'::text AS type,
          d.workspace_id::text AS "workspaceId",
          d.title AS title,
          LEFT(coalesce(d.plain_text, ''), 140) AS snippet,
          (
            CASE WHEN d.title ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
            + CASE WHEN d.plain_text ILIKE ${likePattern} ESCAPE '\\' THEN 0.2 ELSE 0 END
            + COALESCE(similarity(d.title, ${query}), 0) * 0.4
          )::double precision AS score,
          d.updated_at AS "updatedAt",
          NULL::text AS "boardId",
          NULL::text AS "columnName",
          NULL::text AS priority,
          NULL::timestamp AS "completedAt",
          d.is_archived AS "isArchived"
        FROM documents d
        WHERE d.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR d.is_archived = false)
          AND (
            d.title % ${query}
            OR d.title ILIKE ${likePattern} ESCAPE '\\'
            OR d.plain_text ILIKE ${likePattern} ESCAPE '\\'
          )
      `);
    }

    if (includeBoards) {
      fallbackParts.push(Prisma.sql`
        SELECT
          b.id::text AS id,
          'board'::text AS type,
          b.workspace_id::text AS "workspaceId",
          b.name AS title,
          LEFT(coalesce(b.description, ''), 140) AS snippet,
          (
            CASE WHEN b.name ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
            + CASE WHEN coalesce(b.description, '') ILIKE ${likePattern} ESCAPE '\\' THEN 0.2 ELSE 0 END
            + COALESCE(similarity(b.name, ${query}), 0) * 0.4
          )::double precision AS score,
          b.updated_at AS "updatedAt",
          b.id::text AS "boardId",
          NULL::text AS "columnName",
          NULL::text AS priority,
          NULL::timestamp AS "completedAt",
          b.is_archived AS "isArchived"
        FROM boards b
        WHERE b.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR b.is_archived = false)
          AND (
            b.name % ${query}
            OR b.name ILIKE ${likePattern} ESCAPE '\\'
            OR coalesce(b.description, '') ILIKE ${likePattern} ESCAPE '\\'
          )
      `);
    }

    if (includeTasks) {
      fallbackParts.push(Prisma.sql`
        SELECT
          t.id::text AS id,
          'task'::text AS type,
          t.workspace_id::text AS "workspaceId",
          t.title AS title,
          LEFT(coalesce(t.description, ''), 140) AS snippet,
          (
            CASE WHEN t.title ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
            + CASE WHEN coalesce(t.description, '') ILIKE ${likePattern} ESCAPE '\\' THEN 0.2 ELSE 0 END
            + COALESCE(similarity(t.title, ${query}), 0) * 0.4
          )::double precision AS score,
          t.updated_at AS "updatedAt",
          t.board_id::text AS "boardId",
          bc.name AS "columnName",
          t.priority::text AS priority,
          t.completed_at AS "completedAt",
          t.is_archived AS "isArchived"
        FROM tasks t
        INNER JOIN boards b ON b.id = t.board_id
        INNER JOIN board_columns bc ON bc.id = t.column_id
        WHERE t.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR (t.is_archived = false AND b.is_archived = false AND bc.is_archived = false))
          AND (
            t.title % ${query}
            OR t.title ILIKE ${likePattern} ESCAPE '\\'
            OR coalesce(t.description, '') ILIKE ${likePattern} ESCAPE '\\'
          )
      `);
    }

    const combinedFallback = Prisma.join(fallbackParts, ' UNION ALL ');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL pg_trgm.similarity_threshold = 0.25');
      return tx.$queryRaw<SearchQueryRow[]>`
        SELECT * FROM (${combinedFallback}) AS fallback_results
        ORDER BY score DESC, "updatedAt" DESC
        LIMIT ${limit}
      `;
    });
  }

  private async searchLegacy(
    workspaceId: string,
    query: string,
    type: SearchEntityFilter,
    limit: number,
    offset: number,
    includeArchived: boolean,
  ) {
    const likePattern = `%${escapeLikePattern(query)}%`;

    const includeDocs = type === 'all' || type === 'document';
    const includeBoards = type === 'all' || type === 'board';
    const includeTasks = type === 'all' || type === 'task';

    const unionParts: Prisma.Sql[] = [];

    if (includeDocs) {
      unionParts.push(Prisma.sql`
        SELECT
          d.id::text AS id,
          'document'::text AS type,
          d.workspace_id::text AS "workspaceId",
          d.title AS title,
          COALESCE(
            NULLIF(
              ts_headline(
                'english',
                coalesce(d.plain_text, ''),
                plainto_tsquery('english', ${query}),
                'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'
              ),
              ''
            ),
            LEFT(coalesce(d.plain_text, ''), 140)
          ) AS snippet,
          (
            ts_rank_cd(
              to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.plain_text, '')),
              plainto_tsquery('english', ${query})
            ) * 2.0
            + CASE WHEN d.title ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
            + COALESCE(similarity(d.title, ${query}), 0) * 0.4
          )::double precision AS score,
          d.updated_at AS "updatedAt",
          NULL::text AS "boardId",
          NULL::text AS "columnName",
          NULL::text AS priority,
          NULL::timestamp AS "completedAt",
          d.is_archived AS "isArchived"
        FROM documents d
        WHERE d.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR d.is_archived = false)
          AND (
            to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.plain_text, '')) @@ plainto_tsquery('english', ${query})
            OR d.title ILIKE ${likePattern} ESCAPE '\\'
            OR d.plain_text ILIKE ${likePattern} ESCAPE '\\'
            OR similarity(d.title, ${query}) > 0.25
          )
      `);
    }

    if (includeBoards) {
      unionParts.push(Prisma.sql`
        SELECT
          b.id::text AS id,
          'board'::text AS type,
          b.workspace_id::text AS "workspaceId",
          b.name AS title,
          LEFT(coalesce(b.description, ''), 140) AS snippet,
          (
            ts_rank_cd(
              to_tsvector('english', coalesce(b.name, '') || ' ' || coalesce(b.description, '')),
              plainto_tsquery('english', ${query})
            ) * 2.0
            + CASE WHEN b.name ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
            + COALESCE(similarity(b.name, ${query}), 0) * 0.4
          )::double precision AS score,
          b.updated_at AS "updatedAt",
          b.id::text AS "boardId",
          NULL::text AS "columnName",
          NULL::text AS priority,
          NULL::timestamp AS "completedAt",
          b.is_archived AS "isArchived"
        FROM boards b
        WHERE b.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR b.is_archived = false)
          AND (
            to_tsvector('english', coalesce(b.name, '') || ' ' || coalesce(b.description, '')) @@ plainto_tsquery('english', ${query})
            OR b.name ILIKE ${likePattern} ESCAPE '\\'
            OR coalesce(b.description, '') ILIKE ${likePattern} ESCAPE '\\'
            OR similarity(b.name, ${query}) > 0.25
          )
      `);
    }

    if (includeTasks) {
      unionParts.push(Prisma.sql`
        SELECT
          t.id::text AS id,
          'task'::text AS type,
          t.workspace_id::text AS "workspaceId",
          t.title AS title,
          COALESCE(
            NULLIF(
              ts_headline(
                'english',
                coalesce(t.description, ''),
                plainto_tsquery('english', ${query}),
                'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'
              ),
              ''
            ),
            LEFT(coalesce(t.description, ''), 140)
          ) AS snippet,
          (
            ts_rank_cd(
              to_tsvector('english', coalesce(t.title, '') || ' ' || coalesce(t.description, '')),
              plainto_tsquery('english', ${query})
            ) * 2.0
            + CASE WHEN t.title ILIKE ${likePattern} ESCAPE '\\' THEN 0.5 ELSE 0 END
            + COALESCE(similarity(t.title, ${query}), 0) * 0.4
          )::double precision AS score,
          t.updated_at AS "updatedAt",
          t.board_id::text AS "boardId",
          bc.name AS "columnName",
          t.priority::text AS priority,
          t.completed_at AS "completedAt",
          t.is_archived AS "isArchived"
        FROM tasks t
        INNER JOIN boards b ON b.id = t.board_id
        INNER JOIN board_columns bc ON bc.id = t.column_id
        WHERE t.workspace_id = ${workspaceId}::uuid
          AND (${includeArchived}::boolean OR (t.is_archived = false AND b.is_archived = false AND bc.is_archived = false))
          AND (
            to_tsvector('english', coalesce(t.title, '') || ' ' || coalesce(t.description, '')) @@ plainto_tsquery('english', ${query})
            OR t.title ILIKE ${likePattern} ESCAPE '\\'
            OR coalesce(t.description, '') ILIKE ${likePattern} ESCAPE '\\'
            OR similarity(t.title, ${query}) > 0.25
          )
      `);
    }

    const combinedSql = Prisma.join(unionParts, ' UNION ALL ');
    const rows = await this.prisma.$queryRaw<SearchQueryRow[]>`
      SELECT * FROM (${combinedSql}) AS search_results
      ORDER BY score DESC, "updatedAt" DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return this.formatResult(query, limit, offset, rows);
  }

  private formatResult(
    query: string,
    limit: number,
    offset: number,
    rows: SearchQueryRow[],
  ) {
    const items: SearchResultItem[] = rows.map((row) => ({
      id: row.id,
      type: row.type,
      workspaceId: row.workspaceId,
      title: row.title,
      snippet: row.snippet ?? '',
      score: Number(Number(row.score ?? 0).toFixed(4)),
      updatedAt: row.updatedAt,
      boardId: row.boardId,
      columnName: row.columnName,
      priority: row.priority,
      completedAt: row.completedAt,
      isArchived: row.isArchived,
    }));

    return {
      query,
      totalReturned: items.length,
      limit,
      offset,
      items,
    };
  }
}
