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
  throw new Error(`Refusing to profile against non-test database: ${testDbUrl}`);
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
      // Wait for server boot.
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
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

async function main() {
  const persistMode = (process.env.COLLAB_PERSIST_MODE ?? 'sequential').toLowerCase();
  const profileOutPath = path.join(
    os.tmpdir(),
    `syncspace-collab-profile-${persistMode}-${Date.now()}.json`,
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
      COLLAB_PERSIST_MODE: persistMode,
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
        name: 'Profile User',
        email: `p4profile-${unique}@example.com`,
        password: 'BenchPassword1!',
      }),
    });
    const token = reg.accessToken;

    const ws = await httpJson(`${apiBase}/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: `P4 Profile ${unique}` }),
    });

    // Warmup with 2 editors x 2 edits so Prisma PG pool & JIT paths are hot before measuring 50 editors.
    const warmupDocRes = await httpJson(`${apiBase}/workspaces/${ws.id}/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: `Warmup-${unique}` }),
    });
    for (let w = 0; w < 2; w++) {
      const wSock = io(`${wsUrl}/collaboration`, {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      await new Promise((resolve, reject) => {
        wSock.once('connect', resolve);
        wSock.once('connect_error', reject);
      });
      const wDoc = new Y.Doc();
      await new Promise((resolve) => {
        wSock.once('document:sync-response', resolve);
        wSock.emit('document:join', { documentId: warmupDocRes.id, stateVector: Y.encodeStateVector(wDoc) });
      });
      wDoc.getText('content').insert(0, `warmup-${w}`);
      const wu = Y.encodeStateAsUpdate(wDoc);
      await new Promise((resolve) => {
        wSock.once('document:update-ack', resolve);
        wSock.emit('document:update', { documentId: warmupDocRes.id, update: wu, clientUpdateId: `w-${w}`, generation: 1 });
      });
      wSock.close();
      wDoc.destroy();
    }

    const docRes = await httpJson(`${apiBase}/workspaces/${ws.id}/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: `Profile-50-Editors-${unique}` }),
    });
    const docId = docRes.id;

    const editorCount = 50;
    const editsPerEditor = 2;
    const clients = [];
    for (let i = 0; i < editorCount; i++) {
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
      const yDoc = new Y.Doc();
      await new Promise((resolve) => {
        socket.once('document:sync-response', (msg) => {
          const u = toUint8(msg.update);
          if (u.byteLength > 0) Y.applyUpdate(yDoc, u, 'sync');
          resolve();
        });
        socket.emit('document:join', {
          documentId: docId,
          stateVector: Y.encodeStateVector(yDoc),
          yjsClientId: yDoc.clientID,
        });
      });
      clients.push({ idx: i, socket, yDoc });
    }

    const pendingAcks = new Map();
    const ackLatencies = [];
    for (const c of clients) {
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

    for (let r = 0; r < editsPerEditor; r++) {
      await Promise.all(
        clients.map(async (c) => {
          const tag = `[p${c.idx}_${r}]`;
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
          pendingAcks.set(clientUpdateId, performance.now());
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

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline && pendingAcks.size > 0) {
      await delay(50);
    }

    // Allow background compaction & profiler flush debounce (150ms) to settle.
    await delay(500);

    for (const c of clients) {
      c.socket.close();
      c.yDoc.destroy();
    }

    ackLatencies.sort((a, b) => a - b);
    const pct = (p) =>
      ackLatencies.length
        ? Number(ackLatencies[Math.min(ackLatencies.length - 1, Math.ceil((p / 100) * ackLatencies.length) - 1)].toFixed(2))
        : 0;

    const serverProfile = existsSync(profileOutPath)
      ? JSON.parse(readFileSync(profileOutPath, 'utf8'))
      : null;

    console.log(
      JSON.stringify(
        {
          workload: '50-editors x 2-rounds (100 updates)',
          persistMode,
          clientAckMs: {
            count: ackLatencies.length,
            unacked: pendingAcks.size,
            p50: pct(50),
            p95: pct(95),
            p99: pct(99),
          },
          serverProfile,
        },
        null,
        2,
      ),
    );
  } finally {
    killTree(backend);
    if (existsSync(profileOutPath)) {
      rmSync(profileOutPath, { force: true });
    }
  }
}

await main();
