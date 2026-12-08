import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type SearchEntityFilter = 'all' | 'document' | 'board' | 'task';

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

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async searchWorkspace(
    workspaceId: string,
    rawQuery: string,
    options: {
      type?: SearchEntityFilter;
      limit?: number;
      offset?: number;
      includeArchived?: boolean;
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
