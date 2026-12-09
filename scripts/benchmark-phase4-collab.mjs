import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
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
    return { count: 0, minMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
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
    p99Ms: pct(99),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    meanMs: Number((sum / sorted.length).toFixed(2)),
  };
}

function medianOf(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(2));
}

async function httpJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`${url} failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

function toUint8(raw) {
  if (!raw) return new Uint8Array(0);
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (Array.isArray(raw)) return new Uint8Array(raw);
  if (raw.type === 'Buffer' && Array.isArray(raw.data)) return new Uint8Array(raw.data);
  return new Uint8Array(raw);
}

function sampleBackendProc(pid) {
  if (process.platform !== 'win32') return null;
  const out = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Get-Process -Id ${pid} | Select-Object @{N='ws';E={[math]::Round($_.WorkingSet64/1MB,2)}},@{N='cpu';E={[math]::Round($_.CPU,2)}} | ConvertTo-Json`,
    ],
    { encoding: 'utf8' },
  );
  if (out.status !== 0 || !out.stdout.trim()) return null;
  try {
    const parsed = JSON.parse(out.stdout);
    return { workingSetMb: parsed.ws, cpuSeconds: parsed.cpu };
  } catch {
    return null;
  }
}

async function connectClient(wsUrl, token) {
  const socket = io(`${wsUrl}/collaboration`, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

async function joinDocument(socket, documentId, yDoc) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('join timeout')), 10_000);
    socket.once('document:sync-response', (msg) => {
      clearTimeout(timer);
      const u = toUint8(msg.update);
      if (u.byteLength > 0) Y.applyUpdate(yDoc, u, 'sync');
      resolve();
    });
    socket.emit('document:join', {
      documentId,
      stateVector: Y.encodeStateVector(yDoc),
      yjsClientId: yDoc.clientID,
    });
  });
}

async function runBurstWorkload(wsUrl, token, apiBase, workspaceId, editorCount, editsPerEditor) {
  const docRes = await httpJson(`${apiBase}/workspaces/${workspaceId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title: `P4Burst-${editorCount}-${Date.now()}` }),
  });
  const docId = docRes.id;

  const clients = [];
  for (let i = 0; i < editorCount; i++) {
    const socket = await connectClient(wsUrl, token);
    const yDoc = new Y.Doc();
    await joinDocument(socket, docId, yDoc);
    clients.push({ idx: i, socket, yDoc });
  }

  const ackLatencies = [];
  const propLatencies = [];
  let errors = 0;
  const sentTimes = new Map();
  const pendingAcks = new Map();

  for (const c of clients) {
    c.socket.on('document:error', () => {
      errors += 1;
    });
    c.socket.on('document:update-ack', (ack) => {
      if (ack.clientUpdateId && pendingAcks.has(ack.clientUpdateId)) {
        ackLatencies.push(performance.now() - pendingAcks.get(ack.clientUpdateId));
        pendingAcks.delete(ack.clientUpdateId);
      }
    });
    c.socket.on('document:update', (msg) => {
      const bytes = toUint8(msg.update);
      if (bytes.byteLength > 0) Y.applyUpdate(c.yDoc, bytes, 'remote');
      if (c.idx === 0) {
        const text = c.yDoc.getText('content').toJSON();
        for (const [tag, t0] of sentTimes.entries()) {
          if (text.includes(tag)) {
            propLatencies.push(performance.now() - t0);
            sentTimes.delete(tag);
          }
        }
      }
    });
  }

  const burstStart = performance.now();
  for (let r = 0; r < editsPerEditor; r++) {
    await Promise.all(
      clients.map(async (c) => {
        const tag = `[b${c.idx}_${r}]`;
        const update = await new Promise((resolve) => {
          const handler = (u, origin) => {
            if (origin === 'local-bench') {
              c.yDoc.off('update', handler);
              resolve(u);
            }
          };
          c.yDoc.on('update', handler);
          c.yDoc.transact(() => {
            c.yDoc.getText('content').insert(0, tag);
          }, 'local-bench');
        });
        const clientUpdateId = `${c.idx}-${r}-${Math.random().toString(36).slice(2, 7)}`;
        const t0 = performance.now();
        pendingAcks.set(clientUpdateId, t0);
        if (c.idx !== 0) sentTimes.set(tag, t0);
        c.socket.emit('document:update', { documentId: docId, update, clientUpdateId, generation: 1 });
      }),
    );
    await delay(40);
  }

  const allClientsConverged = () => {
    const base = Buffer.from(Y.encodeStateVector(clients[0].yDoc)).toString('hex');
    const baseText = clients[0].yDoc.getText('content').toJSON();
    for (const c of clients) {
      if (
        Buffer.from(Y.encodeStateVector(c.yDoc)).toString('hex') !== base ||
        c.yDoc.getText('content').toJSON() !== baseText
      ) {
        return false;
      }
    }
    return true;
  };

  const settleDeadline = Date.now() + 15_000;
  while (
    Date.now() < settleDeadline &&
    (pendingAcks.size > 0 || sentTimes.size > 0 || !allClientsConverged())
  ) {
    await delay(15);
  }
  const wallMs = performance.now() - burstStart;

  const baselineSv = Buffer.from(Y.encodeStateVector(clients[0].yDoc)).toString('hex');
  const converged = allClientsConverged();

  const reloadSock = await connectClient(wsUrl, token);
  const reloadDoc = new Y.Doc();
  await joinDocument(reloadSock, docId, reloadDoc);
  const reloadConverged =
    Buffer.from(Y.encodeStateVector(reloadDoc)).toString('hex') === baselineSv;
  reloadSock.close();
  reloadDoc.destroy();

  for (const c of clients) {
    c.socket.close();
    c.yDoc.destroy();
  }

  return {
    editorCount,
    totalEdits: editorCount * editsPerEditor,
    errors,
    unackedCount: pendingAcks.size,
    converged,
    reloadConverged,
    throughputUps: Number(((editorCount * editsPerEditor) / (wallMs / 1000)).toFixed(1)),
    durableAck: summarize(ackLatencies),
    peerPropagation: summarize(propLatencies),
  };
}

async function runSustainedWorkload(wsUrl, token, apiBase, workspaceId, editorCount, ratePerSec, durationSec) {
  const docRes = await httpJson(`${apiBase}/workspaces/${workspaceId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title: `P4Sustained-${editorCount}-${ratePerSec}hz-${Date.now()}` }),
  });
  const docId = docRes.id;

  const clients = [];
  for (let i = 0; i < editorCount; i++) {
    const socket = await connectClient(wsUrl, token);
    const yDoc = new Y.Doc();
    await joinDocument(socket, docId, yDoc);
    clients.push({ idx: i, socket, yDoc });
  }

  const ackLatencies = [];
  const pendingAcks = new Map();
  let errors = 0;
  for (const c of clients) {
    c.socket.on('document:error', () => {
      errors += 1;
    });
    c.socket.on('document:update-ack', (ack) => {
      if (ack.clientUpdateId && pendingAcks.has(ack.clientUpdateId)) {
        ackLatencies.push(performance.now() - pendingAcks.get(ack.clientUpdateId));
        pendingAcks.delete(ack.clientUpdateId);
      }
    });
    c.socket.on('document:update', (msg) => {
      const bytes = toUint8(msg.update);
      if (bytes.byteLength > 0) Y.applyUpdate(c.yDoc, bytes, 'remote');
    });
  }

  const intervalMs = Math.round(1000 / ratePerSec);
  const ticks = ratePerSec * durationSec;
  const start = performance.now();

  for (let t = 0; t < ticks; t++) {
    await Promise.all(
      clients.map(async (c) => {
        const tag = `[s${c.idx}_${t}]`;
        const update = await new Promise((resolve) => {
          const handler = (u, origin) => {
            if (origin === 'local-bench') {
              c.yDoc.off('update', handler);
              resolve(u);
            }
          };
          c.yDoc.on('update', handler);
          c.yDoc.transact(() => {
            c.yDoc.getText('content').insert(0, tag);
          }, 'local-bench');
        });
        const clientUpdateId = `s-${c.idx}-${t}-${Math.random().toString(36).slice(2, 6)}`;
        pendingAcks.set(clientUpdateId, performance.now());
        c.socket.emit('document:update', { documentId: docId, update, clientUpdateId, generation: 1 });
      }),
    );
    const nextTarget = start + (t + 1) * intervalMs;
    const waitMs = nextTarget - performance.now();
    if (waitMs > 1) await delay(waitMs);
  }

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && pendingAcks.size > 0) {
    await delay(30);
  }
  const wallMs = performance.now() - start;

  const baselineSv = Buffer.from(Y.encodeStateVector(clients[0].yDoc)).toString('hex');
  let converged = true;
  for (const c of clients) {
    if (Buffer.from(Y.encodeStateVector(c.yDoc)).toString('hex') !== baselineSv) {
      converged = false;
      break;
    }
  }
  for (const c of clients) {
    c.socket.close();
    c.yDoc.destroy();
  }

  return {
    editorCount,
    ratePerSecPerEditor: ratePerSec,
    durationSec,
    totalEdits: editorCount * ticks,
    errors,
    unackedCount: pendingAcks.size,
    converged,
    throughputUps: Number(((editorCount * ticks) / (wallMs / 1000)).toFixed(1)),
    durableAck: summarize(ackLatencies),
  };
}

async function bootServerAndRun(extraEnv, fn) {
  const profileOutPath = path.join(
    os.tmpdir(),
    `syncspace-p4-bench-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`,
  );
  const apiBase = 'http://127.0.0.1:3001/api/v1';
  const wsUrl = 'http://127.0.0.1:3001';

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
      COLLAB_PROFILE_METRICS: '1',
      COLLAB_PROFILE_OUTPUT: profileOutPath,
      ...extraEnv,
    },
    stdio: 'ignore',
  });

  try {
    await waitForHealth(`${apiBase}/health`);
    const unique = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const reg = await httpJson(`${apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Phase4 Bench',
        email: `p4bench-${unique}@example.com`,
        password: 'BenchPassword1!',
      }),
    });
    const token = reg.accessToken;
    const ws = await httpJson(`${apiBase}/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: `P4 Bench ${unique}` }),
    });

    // Warmup 2 editors.
    await runBurstWorkload(wsUrl, token, apiBase, ws.id, 2, 2);
    const result = await fn({ apiBase, wsUrl, token, workspaceId: ws.id });
    await delay(250);
    const procStats = sampleBackendProc(backend.pid);
    const profile = existsSync(profileOutPath)
      ? JSON.parse(readFileSync(profileOutPath, 'utf8'))
      : null;

    return { result, procStats, profile };
  } finally {
    killTree(backend);
    if (existsSync(profileOutPath)) rmSync(profileOutPath, { force: true });
    await delay(200);
  }
}

async function main() {
  // 1. Batch configuration sweep at 50 editors (windows: 2, 5, 10, 20 ms x max sizes: 8, 16, 32, 64).
  const sweep = [];
  for (const windowMs of [2, 5, 10, 20]) {
    for (const maxSize of [8, 16, 32, 64]) {
      const { result, profile } = await bootServerAndRun(
        {
          COLLAB_PERSIST_MODE: 'batched',
          COLLAB_BATCH_WINDOW_MS: String(windowMs),
          COLLAB_BATCH_MAX_SIZE: String(maxSize),
        },
        ({ wsUrl, token, apiBase, workspaceId }) =>
          runBurstWorkload(wsUrl, token, apiBase, workspaceId, 50, 2),
      );
      sweep.push({
        windowMs,
        maxSize,
        p50Ms: result.durableAck.p50Ms,
        p95Ms: result.durableAck.p95Ms,
        serverAckP50Ms: profile?.stages?.ackLatencyMs?.p50Ms ?? null,
        dbTxCount: profile?.counters?.dbTxCount ?? null,
        maxBatchObserved: profile?.counters?.maxBatchSizeObserved ?? null,
        converged: result.converged,
      });
    }
  }

  // Pick fastest converged config for default comparison (lowest p50 + p95 tie-breaker).
  const sortedSweep = [...sweep].sort((a, b) => a.p50Ms - b.p50Ms || a.p95Ms - b.p95Ms);
  const bestConfig = sortedSweep[0];

  // 2. Compare sequential vs winning batched configuration across 2, 5, 10, 25, 50 editors (3 reps).
  const comparison = {};
  for (const mode of ['sequential', 'batched']) {
    const reps = [];
    const envCfg =
      mode === 'sequential'
        ? { COLLAB_PERSIST_MODE: 'sequential' }
        : {
            COLLAB_PERSIST_MODE: 'batched',
            COLLAB_BATCH_WINDOW_MS: String(bestConfig.windowMs),
            COLLAB_BATCH_MAX_SIZE: String(bestConfig.maxSize),
          };

    let lastProc = null;
    let lastProfile = null;
    for (let rep = 0; rep < 3; rep++) {
      const { result, procStats, profile } = await bootServerAndRun(
        envCfg,
        async ({ wsUrl, token, apiBase, workspaceId }) => {
          const tiers = [];
          for (const n of [2, 5, 10, 25, 50]) {
            tiers.push(
              await runBurstWorkload(wsUrl, token, apiBase, workspaceId, n, n >= 25 ? 2 : 5),
            );
          }
          return tiers;
        },
      );
      reps.push(result);
      lastProc = procStats;
      lastProfile = profile;
    }

    const tiersSummary = [2, 5, 10, 25, 50].map((n, idx) => {
      const p50s = reps.map((r) => r[idx].durableAck.p50Ms);
      const p95s = reps.map((r) => r[idx].durableAck.p95Ms);
      const p99s = reps.map((r) => r[idx].durableAck.p99Ms);
      const prop50s = reps.map((r) => r[idx].peerPropagation.p50Ms);
      const prop95s = reps.map((r) => r[idx].peerPropagation.p95Ms);
      const tputs = reps.map((r) => r[idx].throughputUps);
      return {
        editorCount: n,
        totalEdits: reps[0][idx].totalEdits,
        allConverged: reps.every((r) => r[idx].converged && r[idx].reloadConverged),
        totalErrors: reps.reduce((a, r) => a + r[idx].errors, 0),
        totalUnacked: reps.reduce((a, r) => a + r[idx].unackedCount, 0),
        durableAckP50Ms: medianOf(p50s),
        durableAckP95Ms: medianOf(p95s),
        durableAckP99Ms: medianOf(p99s),
        peerPropP50Ms: medianOf(prop50s),
        peerPropP95Ms: medianOf(prop95s),
        throughputUps: medianOf(tputs),
      };
    });

    comparison[mode] = {
      config: envCfg,
      tiers: tiersSummary,
      sampleProcStats: lastProc,
      sampleCounters: lastProfile?.counters ?? null,
      sampleServerAckP50Ms: lastProfile?.stages?.ackLatencyMs?.p50Ms ?? null,
      sampleServerAckP95Ms: lastProfile?.stages?.ackLatencyMs?.p95Ms ?? null,
    };
  }

  // 3. Sustained workloads (10 editors x 2, 5, 10 updates/sec/editor over 4s).
  const sustained = {};
  for (const mode of ['sequential', 'batched']) {
    const envCfg =
      mode === 'sequential'
        ? { COLLAB_PERSIST_MODE: 'sequential' }
        : {
            COLLAB_PERSIST_MODE: 'batched',
            COLLAB_BATCH_WINDOW_MS: String(bestConfig.windowMs),
            COLLAB_BATCH_MAX_SIZE: String(bestConfig.maxSize),
          };
    const { result, profile, procStats } = await bootServerAndRun(
      envCfg,
      async ({ wsUrl, token, apiBase, workspaceId }) => {
        const rates = [];
        for (const rate of [2, 5, 10]) {
          rates.push(await runSustainedWorkload(wsUrl, token, apiBase, workspaceId, 10, rate, 4));
        }
        return rates;
      },
    );
    sustained[mode] = {
      rates: result,
      counters: profile?.counters ?? null,
      serverAckP50Ms: profile?.stages?.ackLatencyMs?.p50Ms ?? null,
      procStats,
    };
  }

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
        sweep,
        bestConfig,
        comparison,
        sustained,
      },
      null,
      2,
    ),
  );
}

await main();
