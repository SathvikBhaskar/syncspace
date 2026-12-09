import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');

const requireFromBackend = createRequire(path.join(backendDir, 'package.json'));
const Y = requireFromBackend('yjs');
const { io } = requireFromBackend('socket.io-client');
const { Client } = requireFromBackend('pg');

const testDbUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';

if (!testDbUrl.includes('syncspace_test')) {
  throw new Error(`Refusing to benchmark against non-test database: ${testDbUrl}`);
}

function killTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

async function waitForHealth(url, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Wait for boot.
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function summarize(samplesMs) {
  if (samplesMs.length === 0) {
    return { count: 0, minMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p) => {
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[idx].toFixed(2));
  };
  return {
    count: sorted.length,
    minMs: Number(sorted[0].toFixed(2)),
    p50Ms: pct(50),
    p95Ms: pct(95),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    meanMs: Number((sum / sorted.length).toFixed(2)),
  };
}

async function httpJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`${url} failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

function collectPlanSummary(node, out = { seqScans: [], indexScans: [] }) {
  const nt = node['Node Type'];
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

async function seedTierDirect(pgClient, workspaceId, userId, tasksCount, docsCount) {
  const boardId = randomUUID();
  const colId = randomUUID();
  await pgClient.query(
    `INSERT INTO boards (id, workspace_id, created_by_id, name, description, is_archived, created_at, updated_at)
     VALUES ($1, $2, $3, 'Release Roadmap Sprint Board', 'Kubernetes deployment milestone planning board', false, NOW(), NOW())`,
    [boardId, workspaceId, userId],
  );
  await pgClient.query(
    `INSERT INTO board_columns (id, board_id, name, position, is_archived, created_at, updated_at)
     VALUES ($1, $2, 'To Do', 1024, false, NOW(), NOW())`,
    [colId, boardId],
  );

  for (let offset = 0; offset < docsCount; offset += 500) {
    const end = Math.min(docsCount, offset + 500);
    const vals = [];
    const params = [];
    let p = 1;
    for (let i = offset; i < end; i++) {
      const hitTag = i % 25 === 0 ? 'kubernetes release milestone' : `architecture guide ${i}`;
      vals.push(`($${p++}::uuid, $${p++}::uuid, $${p++}::uuid, $${p++}, $${p++}, false, NOW(), NOW())`);
      params.push(
        randomUUID(),
        workspaceId,
        userId,
        `Document ${i} ${i % 20 === 0 ? 'Release Plan' : 'Spec Notes'}`,
        `Detailed collaboration specification section ${i} covering ${hitTag} and database indexing notes.`,
      );
    }
    await pgClient.query(
      `INSERT INTO documents (id, workspace_id, created_by_id, title, plain_text, is_archived, created_at, updated_at) VALUES ${vals.join(',')}`,
      params,
    );
  }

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
        workspaceId,
        boardId,
        colId,
        `Task ${i} ${i % 15 === 0 ? 'Release Check' : 'Checklist'}`,
        `Implementation details for ${special} verification and benchmarking.`,
        (i + 1) * 10,
      );
    }
    await pgClient.query(
      `INSERT INTO tasks (id, workspace_id, board_id, column_id, title, description, priority, position, is_archived, created_at, updated_at) VALUES ${vals.join(',')}`,
      params,
    );
  }

  await pgClient.query('ANALYZE documents');
  await pgClient.query('ANALYZE boards');
  await pgClient.query('ANALYZE tasks');
}

function optimizedStage1Sql() {
  return `
    WITH fts_query AS (
      SELECT CASE
        WHEN NULLIF(plainto_tsquery('english', $2), ''::tsquery) IS NOT NULL
         AND NULLIF(to_tsquery('english', $3), ''::tsquery) IS NOT NULL
          THEN plainto_tsquery('english', $2) || to_tsquery('english', $3)
        ELSE COALESCE(
          NULLIF(plainto_tsquery('english', $2), ''::tsquery),
          NULLIF(to_tsquery('english', $3), ''::tsquery)
        )
      END AS tsq
    ),
    candidates AS (
      SELECT d.id::text AS id, 'document'::text AS type, d.workspace_id::text AS "workspaceId", d.title AS title,
        coalesce(d.plain_text, '') AS snippet_source,
        (ts_rank_cd(d.search_vector, (SELECT tsq FROM fts_query)) * 2.0 + CASE WHEN d.title ILIKE $4 ESCAPE '\\' THEN 0.5 ELSE 0 END)::double precision AS score,
        d.updated_at AS "updatedAt"
      FROM documents d
      WHERE (SELECT tsq FROM fts_query) IS NOT NULL AND d.workspace_id = $1::uuid AND d.is_archived = false AND d.search_vector @@ (SELECT tsq FROM fts_query)
      UNION ALL
      SELECT b.id::text AS id, 'board'::text AS type, b.workspace_id::text AS "workspaceId", b.name AS title,
        coalesce(b.description, '') AS snippet_source,
        (ts_rank_cd(b.search_vector, (SELECT tsq FROM fts_query)) * 2.0 + CASE WHEN b.name ILIKE $4 ESCAPE '\\' THEN 0.5 ELSE 0 END)::double precision AS score,
        b.updated_at AS "updatedAt"
      FROM boards b
      WHERE (SELECT tsq FROM fts_query) IS NOT NULL AND b.workspace_id = $1::uuid AND b.is_archived = false AND b.search_vector @@ (SELECT tsq FROM fts_query)
      UNION ALL
      SELECT t.id::text AS id, 'task'::text AS type, t.workspace_id::text AS "workspaceId", t.title AS title,
        coalesce(t.description, '') AS snippet_source,
        (ts_rank_cd(t.search_vector, (SELECT tsq FROM fts_query)) * 2.0 + CASE WHEN t.title ILIKE $4 ESCAPE '\\' THEN 0.5 ELSE 0 END)::double precision AS score,
        t.updated_at AS "updatedAt"
      FROM tasks t
      INNER JOIN boards b ON b.id = t.board_id
      INNER JOIN board_columns bc ON bc.id = t.column_id
      WHERE (SELECT tsq FROM fts_query) IS NOT NULL AND t.workspace_id = $1::uuid AND t.is_archived = false AND b.is_archived = false AND bc.is_archived = false AND t.search_vector @@ (SELECT tsq FROM fts_query)
    ),
    shortlisted AS (
      SELECT * FROM candidates ORDER BY score DESC, "updatedAt" DESC LIMIT 20 OFFSET 0
    )
    SELECT s.id, s.type, s.title, s.score,
      CASE WHEN s.type IN ('document', 'task')
        THEN COALESCE(NULLIF(ts_headline('english', s.snippet_source, (SELECT tsq FROM fts_query), 'MaxWords=20, MinWords=6, ShortWord=2, MaxFragments=1, StartSel="", StopSel=""'), ''), LEFT(s.snippet_source, 140))
        ELSE LEFT(s.snippet_source, 140)
      END AS snippet
    FROM shortlisted s
    ORDER BY s.score DESC, s."updatedAt" DESC
  `;
}

async function runHttpTierBenchmark(searchMode, tiersToSeed) {
  const apiBase = 'http://127.0.0.1:3001/api/v1';
  const wsUrl = 'http://127.0.0.1:3001';
  const pgClient = new Client({ connectionString: testDbUrl });
  await pgClient.connect();

  const backend = spawn('node', ['dist/main.js'], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
      REDIS_HOST: 'localhost',
      REDIS_PORT: '6380',
      REDIS_DB: '1',
      PORT: '3001',
      CORS_ORIGIN: 'http://localhost:5173',
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'benchmark-access-secret-minimum-32-characters',
      JWT_REFRESH_SECRET: 'benchmark-refresh-secret-minimum-32-characters',
      THROTTLE_LIMIT: '10000',
      THROTTLE_AUTH_LIMIT: '10000',
      SEARCH_MODE: searchMode,
    },
    stdio: 'ignore',
  });

  const apiTiers = [];
  let freshness = null;
  let updateWriteSummary = null;

  try {
    await waitForHealth(`${apiBase}/health`);
    const unique = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const reg = await httpJson(`${apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Search Bench',
        email: `p4sbench-${searchMode}-${unique}@example.com`,
        password: 'BenchPassword1!',
      }),
    });
    const token = reg.accessToken;
    const userId = reg.user.id;

    const querySet = ['release', 'releas', 'kubernetes', 'milestone', 'kubernets'];

    for (const tier of tiersToSeed) {
      const ws = await httpJson(`${apiBase}/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: `SBench ${searchMode} ${tier.label} ${unique}` }),
      });

      await seedTierDirect(pgClient, ws.id, userId, tier.tasks, tier.docs);

      // Warm search once.
      await httpJson(`${apiBase}/workspaces/${ws.id}/search?q=release&limit=20`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      const samples = [];
      for (let i = 0; i < 25; i++) {
        const q = querySet[i % querySet.length];
        const t0 = performance.now();
        await httpJson(`${apiBase}/workspaces/${ws.id}/search?q=${encodeURIComponent(q)}&limit=20`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        samples.push(performance.now() - t0);
      }
      apiTiers.push({ tier: tier.label, tasks: tier.tasks, docs: tier.docs, latency: summarize(samples) });

      if (tier.label === '1500' && searchMode === 'optimized') {
        // Measure freshness (10 Yjs edits -> immediate search hit) + document update overhead.
        const freshDoc = await httpJson(`${apiBase}/workspaces/${ws.id}/documents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ title: 'Live Freshness Bench' }),
        });
        const sock = io(`${wsUrl}/collaboration`, {
          auth: { token },
          transports: ['websocket'],
          reconnection: false,
          forceNew: true,
        });
        await new Promise((resolve, reject) => {
          sock.once('connect', resolve);
          sock.once('connect_error', reject);
        });
        const liveDoc = new Y.Doc();
        await new Promise((resolve) => {
          sock.once('document:sync-response', resolve);
          sock.emit('document:join', { documentId: freshDoc.id, stateVector: Y.encodeStateVector(liveDoc) });
        });

        let hits = 0;
        const freshTimes = [];
        const writeTimes = [];
        for (let i = 0; i < 10; i++) {
          const tok = `optfresh_${unique}_${i}`;
          const upd = await new Promise((resolve) => {
            const h = (u, origin) => {
              if (origin === 'local-s') {
                liveDoc.off('update', h);
                resolve(u);
              }
            };
            liveDoc.on('update', h);
            liveDoc.transact(() => {
              liveDoc.getText('content').insert(0, ` ${tok}`);
            }, 'local-s');
          });
          const cid = `sf-${i}`;
          const t0 = performance.now();
          await new Promise((resolve) => {
            const onAck = (ack) => {
              if (ack.clientUpdateId === cid) {
                sock.off('document:update-ack', onAck);
                resolve();
              }
            };
            sock.on('document:update-ack', onAck);
            sock.emit('document:update', { documentId: freshDoc.id, update: upd, clientUpdateId: cid, generation: 1 });
          });
          writeTimes.push(performance.now() - t0);
          const sRes = await httpJson(
            `${apiBase}/workspaces/${ws.id}/search?q=${encodeURIComponent(tok)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          freshTimes.push(performance.now() - t0);
          if (sRes.items.some((item) => item.id === freshDoc.id)) hits += 1;
        }
        sock.close();
        liveDoc.destroy();
        freshness = { immediateHits: hits, latency: summarize(freshTimes) };
        updateWriteSummary = summarize(writeTimes);
      }

      await pgClient.query('DELETE FROM workspaces WHERE id = $1::uuid', [ws.id]);
    }
  } finally {
    killTree(backend);
    await pgClient.end();
    await delay(200);
  }

  return { apiTiers, freshness, updateWriteSummary };
}

async function runExplainAndIndexStorage() {
  const pgClient = new Client({ connectionString: testDbUrl });
  await pgClient.connect();
  const explainResults = [];
  let storageStats = [];

  try {
    const uniq = Date.now().toString(36);
    const userId = randomUUID();
    const wsId = randomUUID();
    await pgClient.query(
      `INSERT INTO users (id, email, name, password_hash, avatar_color, created_at, updated_at)
       VALUES ($1, $2, 'Explain User', 'hash', '#2563eb', NOW(), NOW())`,
      [userId, `explain-${uniq}@example.com`],
    );
    await pgClient.query(
      `INSERT INTO workspaces (id, name, slug, owner_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())`,
      [wsId, `Explain ${uniq}`, `explain-${uniq}`, userId],
    );
    await pgClient.query(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, joined_at, updated_at)
       VALUES ($1, $2, $3, 'OWNER', NOW(), NOW())`,
      [randomUUID(), wsId, userId],
    );

    await seedTierDirect(pgClient, wsId, userId, 3500, 1500);

    const explainQueries = [
      { kind: 'exact', q: 'release', prefix: 'release:*' },
      { kind: 'prefix', q: 'kubern', prefix: 'kubern:*' },
      { kind: 'multiword', q: 'kubernetes release', prefix: 'kubernetes:* & release:*' },
    ];

    for (const eq of explainQueries) {
      const like = `%${eq.q}%`;
      await pgClient.query(optimizedStage1Sql(), [wsId, eq.q, eq.prefix, like]);
      const planRes = await pgClient.query(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${optimizedStage1Sql()}`,
        [wsId, eq.q, eq.prefix, like],
      );
      const planJson = planRes.rows[0]['QUERY PLAN'][0];
      const summary = collectPlanSummary(planJson.Plan);
      explainResults.push({
        tier: '5000',
        kind: eq.kind,
        query: eq.q,
        planningMs: Number(planJson['Planning Time'].toFixed(2)),
        executionMs: Number(planJson['Execution Time'].toFixed(2)),
        sharedHitBlocks: planJson.Plan['Shared Hit Blocks'] ?? 0,
        sharedReadBlocks: planJson.Plan['Shared Read Blocks'] ?? 0,
        seqScans: summary.seqScans,
        indexScans: summary.indexScans,
      });
    }

    const idxRes = await pgClient.query(`
      SELECT
        indexname,
        tablename,
        pg_size_pretty(pg_relation_size(indexname::regclass)) AS size_pretty,
        pg_relation_size(indexname::regclass)::bigint AS size_bytes
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename IN ('documents', 'boards', 'tasks')
        AND indexname LIKE '%gin%' OR indexname LIKE '%trgm%'
      ORDER BY tablename, indexname
    `);
    storageStats = idxRes.rows.map((r) => ({
      table: r.tablename,
      index: r.indexname,
      sizePretty: r.size_pretty,
      sizeBytes: Number(r.size_bytes),
    }));

    await pgClient.query('DELETE FROM workspaces WHERE id = $1::uuid', [wsId]);
    await pgClient.query('DELETE FROM users WHERE id = $1::uuid', [userId]);
  } finally {
    await pgClient.end();
  }

  return { explainResults, storageStats };
}

async function main() {
  const tiers = [
    { label: '200', tasks: 100, docs: 100 },
    { label: '1000', tasks: 500, docs: 500 },
    { label: '1500', tasks: 1000, docs: 500 },
    { label: '5000', tasks: 3500, docs: 1500 },
  ];

  const legacy = await runHttpTierBenchmark('legacy', tiers);
  const optimized = await runHttpTierBenchmark('optimized', tiers);
  const explainAndStorage = await runExplainAndIndexStorage();

  console.log(
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        environment: {
          os: `${os.type()} ${os.release()} (${os.arch()})`,
          cpus: `${os.cpus()[0]?.model ?? 'unknown'} x ${os.cpus().length}`,
          totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
          nodeVersion: process.version,
        },
        legacy: legacy.apiTiers,
        optimized: optimized.apiTiers,
        freshness: optimized.freshness,
        docUpdateWithGeneratedTsvectorMs: optimized.updateWriteSummary,
        optimizedExplain5000: explainAndStorage.explainResults,
        indexStorageStats: explainAndStorage.storageStats,
      },
      null,
      2,
    ),
  );
}

await main();
