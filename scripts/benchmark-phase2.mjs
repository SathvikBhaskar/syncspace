import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');

// Resolve yjs and socket.io-client from backend/node_modules so no extra install is needed.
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
    await delay(350);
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
  if (typeof raw === 'object' && raw !== null && 'data' in raw) {
    return new Uint8Array(raw.data);
  }
  return new Uint8Array(0);
}

function connectClient(wsUrl, token) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const socket = io(`${wsUrl}/collaboration`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    socket.once('connect', () => resolve({ socket, connectMs: performance.now() - start }));
    socket.once('connect_error', (err) => reject(err));
  });
}

function joinDocument(socket, documentId, yDoc) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const timer = setTimeout(() => reject(new Error('Join timeout')), 15_000);
    socket.once('document:sync-response', (payload) => {
      clearTimeout(timer);
      const u = toUint8(payload.update);
      if (u.byteLength > 0) Y.applyUpdate(yDoc, u, 'server-sync');
      resolve({
        loadMs: performance.now() - start,
        generation: payload.generation,
      });
    });
    socket.emit('document:join', {
      documentId,
      stateVector: Y.encodeStateVector(yDoc),
      yjsClientId: yDoc.clientID,
    });
  });
}

function sampleBackendProc(pid) {
  if (process.platform !== 'win32') return null;
  const out = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `$p = Get-Process -Id ${pid}; Write-Output "$($p.WorkingSet64),$($p.CPU)"`,
    ],
    { encoding: 'utf8' },
  );
  const [wsStr, cpuStr] = out.stdout.trim().split(',');
  const ws = Number.parseFloat(wsStr);
  const cpu = Number.parseFloat(cpuStr);
  return {
    workingSetMb: Number.isNaN(ws) ? null : Number((ws / 1024 / 1024).toFixed(2)),
    cpuSeconds: Number.isNaN(cpu) ? null : Number(cpu.toFixed(2)),
  };
}

async function runConcurrentEditorsWorkload(wsUrl, token, apiBase, editorCount, editsPerEditor) {
  const docRes = await httpJson(`${apiBase}/workspaces/${globalWorkspaceId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title: `Bench-${editorCount}-Editors` }),
  });
  const docId = docRes.id;

  const clients = [];
  const connectLatencies = [];
  const loadLatencies = [];

  for (let i = 0; i < editorCount; i++) {
    const { socket, connectMs } = await connectClient(wsUrl, token);
    connectLatencies.push(connectMs);
    const yDoc = new Y.Doc();
    const { loadMs } = await joinDocument(socket, docId, yDoc);
    loadLatencies.push(loadMs);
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
        const start = pendingAcks.get(ack.clientUpdateId);
        ackLatencies.push(performance.now() - start);
        pendingAcks.delete(ack.clientUpdateId);
      }
    });
    c.socket.on('document:update', (msg) => {
      const bytes = toUint8(msg.update);
      if (bytes.byteLength > 0) {
        Y.applyUpdate(c.yDoc, bytes, 'remote');
      }
      // Track peer propagation latency for tagged edits on client 0.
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

  // Send edits concurrently across all editors in rounds.
  for (let r = 0; r < editsPerEditor; r++) {
    await Promise.all(
      clients.map(async (c) => {
        const tag = `[e${c.idx}_${r}]`;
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
        if (c.idx !== 0) {
          sentTimes.set(tag, t0);
        }

        c.socket.emit('document:update', {
          documentId: docId,
          update,
          clientUpdateId,
          generation: 1,
        });
      }),
    );
    await delay(40);
  }

  // Wait for acks & propagation to settle (up to 15s).
  const settleDeadline = Date.now() + 15_000;
  while (Date.now() < settleDeadline && (pendingAcks.size > 0 || sentTimes.size > 0)) {
    await delay(50);
  }

  // Verify final canonical convergence across ALL clients.
  const baselineSv = Buffer.from(Y.encodeStateVector(clients[0].yDoc)).toString('hex');
  const baselineText = clients[0].yDoc.getText('content').toJSON();
  let converged = true;
  for (const c of clients) {
    const sv = Buffer.from(Y.encodeStateVector(c.yDoc)).toString('hex');
    if (sv !== baselineSv || c.yDoc.getText('content').toJSON() !== baselineText) {
      converged = false;
      break;
    }
  }

  // Reconnect + reload timing on a fresh client joining the persisted document.
  const { socket: reloadSock } = await connectClient(wsUrl, token);
  const reloadDoc = new Y.Doc();
  const { loadMs: reloadMs } = await joinDocument(reloadSock, docId, reloadDoc);
  const reloadConverged =
    Buffer.from(Y.encodeStateVector(reloadDoc)).toString('hex') === baselineSv;
  reloadSock.close();

  // Save a named version snapshot and time it.
  const snapStart = performance.now();
  await httpJson(`${apiBase}/documents/${docId}/versions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ label: `bench-${editorCount}` }),
  });
  const snapshotMs = Number((performance.now() - snapStart).toFixed(2));
  const encodedStateBytes = Y.encodeStateAsUpdate(clients[0].yDoc).byteLength;

  for (const c of clients) {
    c.socket.close();
    c.yDoc.destroy();
  }
  reloadDoc.destroy();

  return {
    editorCount,
    editsPerEditor,
    totalEdits: editorCount * editsPerEditor,
    errors,
    unackedCount: pendingAcks.size,
    converged,
    reloadConverged,
    wsConnect: summarize(connectLatencies),
    docLoad: summarize(loadLatencies),
    durableAck: summarize(ackLatencies),
    peerPropagation: summarize(propLatencies),
    populatedReloadMs: Number(reloadMs.toFixed(2)),
    snapshotSaveMs: snapshotMs,
    encodedStateBytes,
  };
}

let globalWorkspaceId = '';

async function main() {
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
    },
    stdio: 'ignore',
  });

  try {
    await waitForHealth(`${apiBase}/health`);

    const unique = Date.now().toString(36);
    const reg = await httpJson(`${apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Phase2 Bench',
        email: `p2bench-${unique}@example.com`,
        password: 'BenchPassword1!',
      }),
    });
    const token = reg.accessToken;

    const ws = await httpJson(`${apiBase}/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: `P2 Bench ${unique}` }),
    });
    globalWorkspaceId = ws.id;

    // Warmup run (2 editors, 2 edits)
    await runConcurrentEditorsWorkload(wsUrl, token, apiBase, 2, 2);

    const workloads = [];
    for (const n of [2, 5, 10, 25, 50]) {
      const edits = n >= 25 ? 2 : 5;
      workloads.push(await runConcurrentEditorsWorkload(wsUrl, token, apiBase, n, edits));
    }

    const procStats = sampleBackendProc(backend.pid);

    const output = {
      timestamp: new Date().toISOString(),
      environment: {
        os: `${os.type()} ${os.release()} (${os.arch()})`,
        cpus: `${os.cpus()[0]?.model ?? 'unknown'} x ${os.cpus().length}`,
        totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
        nodeVersion: process.version,
        backendProcess: procStats,
      },
      workloads,
    };

    console.log(JSON.stringify(output, null, 2));
  } finally {
    killTree(backend);
  }
}

await main();
