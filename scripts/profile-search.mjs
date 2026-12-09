import { createRequire } from 'node:module';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..', 'backend');
const requireFromBackend = createRequire(path.join(backendDir, 'package.json'));
const { Client } = requireFromBackend('pg');

const testDbUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';

if (!testDbUrl.includes('syncspace_test')) {
  throw new Error(`Refusing to profile against non-test database: ${testDbUrl}`);
}

function collectPlanSummary(node, out = { scanTypes: new Set(), seqScans: [], indexScans: [] }) {
  const nt = node['Node Type'];
  if (nt) out.scanTypes.add(nt);
  if (nt === 'Seq Scan' && node['Relation Name']) {
    out.seqScans.push({
      table: node['Relation Name'],
      rowsRemoved: node['Rows Removed by Filter'] ?? 0,
      actualRows: node['Actual Rows'] ?? 0,
    });
  }
  if ((nt === 'Bitmap Index Scan' || nt === 'Index Scan' || nt === 'Index Only Scan') && node['Index Name']) {
    out.indexScans.push({
      type: nt,
      index: node['Index Name'],
      actualRows: node['Actual Rows'] ?? 0,
    });
  }
  for (const child of node.Plans ?? []) {
    collectPlanSummary(child, out);
  }
  return out;
}

async function seedDataset(client, tasksCount, docsCount) {
  const userId = randomUUID();
  const wsId = randomUUID();
  const boardId = randomUUID();
  const colId = randomUUID();
  const uniq = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

  await client.query(
    `INSERT INTO users (id, email, name, password_hash, avatar_color, created_at, updated_at)
     VALUES ($1, $2, $3, 'hash', '#2563eb', NOW(), NOW())`,
    [userId, `searchprof-${uniq}@example.com`, 'Search Profiler'],
  );
  await client.query(
    `INSERT INTO workspaces (id, name, slug, owner_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, NOW(), NOW())`,
    [wsId, `SearchProf ${uniq}`, `search-prof-${uniq}`, userId],
  );
  await client.query(
    `INSERT INTO workspace_members (id, workspace_id, user_id, role, joined_at, updated_at)
     VALUES ($1, $2, $3, 'OWNER', NOW(), NOW())`,
    [randomUUID(), wsId, userId],
  );
  await client.query(
    `INSERT INTO boards (id, workspace_id, created_by_id, name, description, is_archived, created_at, updated_at)
     VALUES ($1, $2, $3, 'Release Roadmap Sprint Board', 'Kubernetes deployment milestone planning board', false, NOW(), NOW())`,
    [boardId, wsId, userId],
  );
  await client.query(
    `INSERT INTO board_columns (id, board_id, name, position, is_archived, created_at, updated_at)
     VALUES ($1, $2, 'To Do', 1024, false, NOW(), NOW())`,
    [colId, boardId],
  );

  // Batch insert docs
  if (docsCount > 0) {
    const vals = [];
    const params = [];
    let p = 1;
    for (let i = 0; i < docsCount; i++) {
      const hitTag = i % 25 === 0 ? 'kubernetes release milestone' : `architecture guide ${i}`;
      vals.push(`($${p++}::uuid, $${p++}::uuid, $${p++}::uuid, $${p++}, $${p++}, false, NOW(), NOW())`);
      params.push(
        randomUUID(),
        wsId,
        userId,
        `Document ${i} ${i % 20 === 0 ? 'Release Plan' : 'Spec Notes'}`,
        `Detailed collaboration specification section ${i} covering ${hitTag} and database indexing notes.`,
      );
    }
    await client.query(
      `INSERT INTO documents (id, workspace_id, created_by_id, title, plain_text, is_archived, created_at, updated_at) VALUES ${vals.join(',')}`,
      params,
    );
  }

  // Batch insert tasks (chunked to stay well under 65k PG parameter limit)
  for (let offset = 0; offset < tasksCount; offset += 500) {
    const end = Math.min(tasksCount, offset + 500);
    const vals = [];
    const params = [];
    let p = 1;
    for (let i = offset; i < end; i++) {
      const special = i % 30 === 0 ? 'kubernetes sprint milestone' : `workflow item ${i}`;
      vals.push(
        `($${p++}::uuid, $${p++}::uuid, $${p++}::uuid, $${p++}::uuid, $${p++}, $${p++}, 'MEDIUM'::"TaskPriority", $${p++}, false, NOW(), NOW())`,
      );
      params.push(
        randomUUID(),
        wsId,
        boardId,
        colId,
        `Task ${i} ${i % 15 === 0 ? 'Release Check' : 'Checklist'}`,
        `Implementation details for ${special} verification and benchmarking.`,
        (i + 1) * 10,
      );
    }
    await client.query(
      `INSERT INTO tasks (id, workspace_id, board_id, column_id, title, description, priority, position, is_archived, created_at, updated_at) VALUES ${vals.join(',')}`,
      params,
    );
  }

  await client.query('ANALYZE documents');
  await client.query('ANALYZE boards');
  await client.query('ANALYZE tasks');
  return { wsId, userId };
}

function legacySql() {
  return `
    SELECT * FROM (
      SELECT
        d.id::text AS id,
        'document'::text AS type,
        d.workspace_id::text AS "workspaceId",
        d.title AS title,
        COALESCE(
          NULLIF(
            ts_headline('english', coalesce(d.plain_text, ''), plainto_tsquery('english', $2),
              'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'),
            ''
          ),
          LEFT(coalesce(d.plain_text, ''), 140)
        ) AS snippet,
        (
          ts_rank_cd(to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.plain_text, '')), plainto_tsquery('english', $2)) * 2.0
          + CASE WHEN d.title ILIKE $3 ESCAPE '\\' THEN 0.5 ELSE 0 END
          + COALESCE(similarity(d.title, $2), 0) * 0.4
        )::double precision AS score,
        d.updated_at AS "updatedAt"
      FROM documents d
      WHERE d.workspace_id = $1::uuid
        AND d.is_archived = false
        AND (
          to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.plain_text, '')) @@ plainto_tsquery('english', $2)
          OR d.title ILIKE $3 ESCAPE '\\'
          OR d.plain_text ILIKE $3 ESCAPE '\\'
          OR similarity(d.title, $2) > 0.25
        )
      UNION ALL
      SELECT
        b.id::text AS id,
        'board'::text AS type,
        b.workspace_id::text AS "workspaceId",
        b.name AS title,
        LEFT(coalesce(b.description, ''), 140) AS snippet,
        (
          ts_rank_cd(to_tsvector('english', coalesce(b.name, '') || ' ' || coalesce(b.description, '')), plainto_tsquery('english', $2)) * 2.0
          + CASE WHEN b.name ILIKE $3 ESCAPE '\\' THEN 0.5 ELSE 0 END
          + COALESCE(similarity(b.name, $2), 0) * 0.4
        )::double precision AS score,
        b.updated_at AS "updatedAt"
      FROM boards b
      WHERE b.workspace_id = $1::uuid
        AND b.is_archived = false
        AND (
          to_tsvector('english', coalesce(b.name, '') || ' ' || coalesce(b.description, '')) @@ plainto_tsquery('english', $2)
          OR b.name ILIKE $3 ESCAPE '\\'
          OR coalesce(b.description, '') ILIKE $3 ESCAPE '\\'
          OR similarity(b.name, $2) > 0.25
        )
      UNION ALL
      SELECT
        t.id::text AS id,
        'task'::text AS type,
        t.workspace_id::text AS "workspaceId",
        t.title AS title,
        COALESCE(
          NULLIF(
            ts_headline('english', coalesce(t.description, ''), plainto_tsquery('english', $2),
              'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'),
            ''
          ),
          LEFT(coalesce(t.description, ''), 140)
        ) AS snippet,
        (
          ts_rank_cd(to_tsvector('english', coalesce(t.title, '') || ' ' || coalesce(t.description, '')), plainto_tsquery('english', $2)) * 2.0
          + CASE WHEN t.title ILIKE $3 ESCAPE '\\' THEN 0.5 ELSE 0 END
          + COALESCE(similarity(t.title, $2), 0) * 0.4
        )::double precision AS score,
        t.updated_at AS "updatedAt"
      FROM tasks t
      INNER JOIN boards b ON b.id = t.board_id
      INNER JOIN board_columns bc ON bc.id = t.column_id
      WHERE t.workspace_id = $1::uuid
        AND t.is_archived = false AND b.is_archived = false AND bc.is_archived = false
        AND (
          to_tsvector('english', coalesce(t.title, '') || ' ' || coalesce(t.description, '')) @@ plainto_tsquery('english', $2)
          OR t.title ILIKE $3 ESCAPE '\\'
          OR coalesce(t.description, '') ILIKE $3 ESCAPE '\\'
          OR similarity(t.title, $2) > 0.25
        )
    ) AS search_results
    ORDER BY score DESC, "updatedAt" DESC
    LIMIT 20 OFFSET 0
  `;
}

async function main() {
  const client = new Client({ connectionString: testDbUrl });
  await client.connect();

  const tiers = [
    { label: '200', tasks: 100, docs: 100 },
    { label: '1000', tasks: 500, docs: 500 },
    { label: '1500', tasks: 1000, docs: 500 },
    { label: '5000', tasks: 3500, docs: 1500 },
  ];

  const queries = [
    { kind: 'exact', q: 'release' },
    { kind: 'prefix', q: 'releas' },
    { kind: 'multiword', q: 'kubernetes release' },
    { kind: 'typo', q: 'kubernets' },
  ];

  const report = [];
  try {
    for (const tier of tiers) {
      const { wsId, userId } = await seedDataset(client, tier.tasks, tier.docs);
      const tierResults = [];
      try {
        for (const item of queries) {
          const like = `%${item.q}%`;
          // Warm query once before measuring.
          await client.query(legacySql(), [wsId, item.q, like]);
          const res = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${legacySql()}`, [
            wsId,
            item.q,
            like,
          ]);
          const planJson = res.rows[0]['QUERY PLAN'][0];
          const root = planJson.Plan;
          const summary = collectPlanSummary(root);
          tierResults.push({
            kind: item.kind,
            query: item.q,
            planningMs: Number(planJson['Planning Time'].toFixed(2)),
            executionMs: Number(planJson['Execution Time'].toFixed(2)),
            returnedRows: root['Actual Rows'],
            sharedHitBlocks: root['Shared Hit Blocks'] ?? 0,
            sharedReadBlocks: root['Shared Read Blocks'] ?? 0,
            seqScans: summary.seqScans,
            indexScans: summary.indexScans,
          });
        }
      } finally {
        await client.query('DELETE FROM workspaces WHERE id = $1::uuid', [wsId]);
        await client.query('DELETE FROM users WHERE id = $1::uuid', [userId]);
      }
      report.push({ tier: tier.label, tasks: tier.tasks, docs: tier.docs, queries: tierResults });
    }
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), mode: 'legacy', report }, null, 2));
  } finally {
    await client.end();
  }
}

await main();
