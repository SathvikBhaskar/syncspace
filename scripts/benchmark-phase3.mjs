import { spawn, spawnSync } from 'node:child_process';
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
      // Wait for server boot.
    }
    await delay(300);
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

function connectSocket(wsUrl, token) {
  return new Promise((resolve, reject) => {
    const socket = io(`${wsUrl}/collaboration`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => reject(err));
  });
}

function waitForEvent(socket, event, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function batchRun(items, concurrency, fn) {
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    await Promise.all(slice.map(fn));
  }
}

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
      THROTTLE_LIMIT: '100000',
      THROTTLE_AUTH_LIMIT: '100000',
    },
    stdio: 'ignore',
  });

  try {
    await waitForHealth(`${apiBase}/health`);

    const unique = Date.now().toString(36);
    const owner = await httpJson(`${apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'P3 Bench Owner',
        email: `p3bench-owner-${unique}@example.com`,
        password: 'BenchPassword1!',
      }),
    });
    const peer = await httpJson(`${apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'P3 Bench Peer',
        email: `p3bench-peer-${unique}@example.com`,
        password: 'BenchPassword1!',
      }),
    });

    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${owner.accessToken}`,
    };
    const peerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${peer.accessToken}`,
    };

    const ws = await httpJson(`${apiBase}/workspaces`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: `P3 Bench ${unique}` }),
    });
    const workspaceId = ws.id;

    const inv = await httpJson(`${apiBase}/workspaces/${workspaceId}/invitations`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ email: peer.user.email, role: 'EDITOR' }),
    });
    await httpJson(`${apiBase}/invitations/accept`, {
      method: 'POST',
      headers: peerHeaders,
      body: JSON.stringify({ token: inv.token }),
    });

    const board = await httpJson(`${apiBase}/workspaces/${workspaceId}/boards`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: `Bench Board ${unique}` }),
    });
    const boardId = board.id;
    const col0 = board.columns[0].id;
    const col1 = board.columns[1].id;

    const peerSocket = await connectSocket(wsUrl, peer.accessToken);
    const ownerSocket = await connectSocket(wsUrl, owner.accessToken);
    const joinedP = waitForEvent(peerSocket, 'board:joined');
    peerSocket.emit('board:join', { boardId });
    await joinedP;

    // 1. Task creation latency (30 tasks)
    const taskCreateSamples = [];
    const createdTaskIds = [];
    for (let i = 0; i < 30; i += 1) {
      const t0 = performance.now();
      const created = await httpJson(`${apiBase}/boards/${boardId}/tasks`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          columnId: col0,
          title: `Bench Kanban Task ${i} SearchTerm${i % 10}`,
          description: `Transactional Kanban benchmark item ${i} index token alpha_${i}`,
          priority: i % 2 === 0 ? 'HIGH' : 'MEDIUM',
        }),
      });
      taskCreateSamples.push(performance.now() - t0);
      createdTaskIds.push(created.id);
    }

    // 2. Board loading latency (20 reads on 30-task board)
    const boardLoadSamples = [];
    for (let i = 0; i < 20; i += 1) {
      const t0 = performance.now();
      await httpJson(`${apiBase}/boards/${boardId}`, { headers: ownerHeaders });
      boardLoadSamples.push(performance.now() - t0);
    }

    // 3. Task move + real-time propagation latency (20 moves)
    const taskMoveSamples = [];
    const taskPropSamples = [];
    for (let i = 0; i < 20; i += 1) {
      const targetCol = i % 2 === 0 ? col1 : col0;
      const taskId = createdTaskIds[i];
      const evtP = waitForEvent(peerSocket, 'board:event');
      const t0 = performance.now();
      await httpJson(`${apiBase}/tasks/${taskId}/move`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ targetColumnId: targetCol, targetIndex: 0 }),
      });
      const moveMs = performance.now() - t0;
      await evtP;
      const propMs = performance.now() - t0;
      taskMoveSamples.push(moveMs);
      taskPropSamples.push(propMs);
    }

    // 4. Concurrent task moves: 10 distinct pairs at targetIndex 0 + 10 conflicting same-task pairs
    const concurrentDistinctMs = [];
    let distinctPositionCollisions = 0;
    for (let i = 0; i < 10; i += 1) {
      const tA = createdTaskIds[i];
      const tB = createdTaskIds[i + 10];
      const t0 = performance.now();
      const [resA, resB] = await Promise.all([
        httpJson(`${apiBase}/tasks/${tA}/move`, {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ targetColumnId: col1, targetIndex: 0 }),
        }),
        httpJson(`${apiBase}/tasks/${tB}/move`, {
          method: 'POST',
          headers: peerHeaders,
          body: JSON.stringify({ targetColumnId: col1, targetIndex: 0 }),
        }),
      ]);
      concurrentDistinctMs.push(performance.now() - t0);
      if (resA.position === resB.position) {
        distinctPositionCollisions += 1;
      }
    }

    let conflictWinners = 0;
    let conflictRejects = 0;
    const conflictTargetId = createdTaskIds[25];
    for (let i = 0; i < 10; i += 1) {
      const detail = await httpJson(`${apiBase}/boards/${boardId}`, { headers: ownerHeaders });
      const currentTask = detail.tasks.find((t) => t.id === conflictTargetId);
      const [r1, r2] = await Promise.all([
        fetch(`${apiBase}/tasks/${conflictTargetId}/move`, {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({
            targetColumnId: i % 2 === 0 ? col1 : col0,
            targetIndex: 0,
            expectedVersion: currentTask.version,
          }),
        }),
        fetch(`${apiBase}/tasks/${conflictTargetId}/move`, {
          method: 'POST',
          headers: peerHeaders,
          body: JSON.stringify({
            targetColumnId: i % 2 === 0 ? col0 : col1,
            targetIndex: 0,
            expectedVersion: currentTask.version,
          }),
        }),
      ]);
      const statuses = [r1.status, r2.status];
      conflictWinners += statuses.filter((s) => s === 200).length;
      conflictRejects += statuses.filter((s) => s === 409).length;
    }

    // 5. Comments & notifications persistence + real-time delivery latency (20 iterations)
    const commentCreateSamples = [];
    const notifDeliverSamples = [];
    const sampleTaskId = createdTaskIds[0];
    for (let i = 0; i < 20; i += 1) {
      const notifP = waitForEvent(peerSocket, 'notification:new');
      const t0 = performance.now();
      await httpJson(`${apiBase}/tasks/${sampleTaskId}/comments`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          body: `Benchmark review #${i} for @[${peer.user.name}](${peer.user.id})`,
        }),
      });
      const persistMs = performance.now() - t0;
      await notifP;
      const deliverMs = performance.now() - t0;
      commentCreateSamples.push(persistMs);
      notifDeliverSamples.push(deliverMs);
    }

    // 6. Search latency across 100/500/1000 tasks & 100/500 docs
    let seededTasks = 30;
    let seededDocs = 0;

    async function seedUpTo(targetTasks, targetDocs) {
      const newTaskIndices = [];
      for (let i = seededTasks; i < targetTasks; i += 1) {
        newTaskIndices.push(i);
      }
      await batchRun(newTaskIndices, 20, (i) =>
        httpJson(`${apiBase}/boards/${boardId}/tasks`, {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({
            columnId: col0,
            title: `Searchable Task ${i} Milestone${i % 15}`,
            description: `Full-text indexed task payload record_${i} distributed cache benchmark`,
            priority: 'MEDIUM',
          }),
        }),
      );
      seededTasks = targetTasks;

      const newDocIndices = [];
      for (let i = seededDocs; i < targetDocs; i += 1) {
        newDocIndices.push(i);
      }
      await batchRun(newDocIndices, 20, (i) =>
        httpJson(`${apiBase}/workspaces/${workspaceId}/documents`, {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({
            title: `Engineering Spec ${i} Consensus${i % 20}`,
          }),
        }),
      );
      seededDocs = targetDocs;
    }

    async function measureSearchQueries(count = 25) {
      const samples = [];
      const terms = ['Consensus0', 'Milestone3', 'distributed', 'Benchmark', 'Spec'];
      for (let i = 0; i < count; i += 1) {
        const q = terms[i % terms.length];
        const t0 = performance.now();
        await httpJson(
          `${apiBase}/workspaces/${workspaceId}/search?q=${encodeURIComponent(q)}&limit=20`,
          { headers: ownerHeaders },
        );
        samples.push(performance.now() - t0);
      }
      return summarize(samples);
    }

    const searchTiers = [];
    for (const tier of [
      { tasks: 100, docs: 100 },
      { tasks: 500, docs: 500 },
      { tasks: 1000, docs: 500 },
    ]) {
      await seedUpTo(tier.tasks, tier.docs);
      const stats = await measureSearchQueries(25);
      searchTiers.push({ tasks: tier.tasks, documents: tier.docs, ...stats });
    }

    // 7. Search freshness after live Yjs collaborative edit (10 iterations)
    const freshDoc = await httpJson(`${apiBase}/workspaces/${workspaceId}/documents`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ title: `Freshness Bench Doc ${unique}` }),
    });
    const syncP = waitForEvent(ownerSocket, 'document:sync-response');
    ownerSocket.emit('document:join', { documentId: freshDoc.id });
    await syncP;

    const freshnessTotalMs = [];
    let freshnessHits = 0;
    const liveDoc = new Y.Doc();
    for (let i = 0; i < 10; i += 1) {
      const keyword = `FreshToken${unique}${i}`;
      const update = await new Promise((resolve) => {
        const handler = (u, origin) => {
          if (origin === 'bench') {
            liveDoc.off('update', handler);
            resolve(u);
          }
        };
        liveDoc.on('update', handler);
        liveDoc.transact(() => {
          liveDoc.getXmlFragment('default').insert(0, [new Y.XmlText(`${keyword} `)]);
        }, 'bench');
      });

      const ackP = waitForEvent(ownerSocket, 'document:update-ack');
      const t0 = performance.now();
      ownerSocket.emit('document:update', {
        documentId: freshDoc.id,
        update,
        clientUpdateId: `fresh-${i}`,
        generation: 1,
      });
      await ackP;

      const sRes = await httpJson(
        `${apiBase}/workspaces/${workspaceId}/search?q=${encodeURIComponent(keyword)}`,
        { headers: ownerHeaders },
      );
      freshnessTotalMs.push(performance.now() - t0);
      if (sRes.items.some((item) => item.id === freshDoc.id)) {
        freshnessHits += 1;
      }
    }
    liveDoc.destroy();

    peerSocket.close();
    ownerSocket.close();

    const procStats = sampleBackendProc(backend.pid);
    console.log(
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          environment: {
            os: `${os.type()} ${os.release()} (${os.arch()})`,
            cpus: `${os.cpus()[0]?.model ?? 'unknown'} x ${os.cpus().length}`,
            totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
            nodeVersion: process.version,
            backendProcess: procStats,
          },
          boardOperations: {
            taskCreate30: summarize(taskCreateSamples),
            boardLoad30Tasks20x: summarize(boardLoadSamples),
            taskMove20: summarize(taskMoveSamples),
            realtimeTaskPropagation20: summarize(taskPropSamples),
            concurrentDistinctPairs10: {
              latency: summarize(concurrentDistinctMs),
              positionCollisions: distinctPositionCollisions,
            },
            concurrentSameTask10Pairs: {
              winners: conflictWinners,
              optimistic409Conflicts: conflictRejects,
            },
          },
          commentsAndNotifications: {
            commentWithMentionPersist20: summarize(commentCreateSamples),
            realtimeNotificationDelivery20: summarize(notifDeliverSamples),
          },
          searchAndFreshness: {
            tiers: searchTiers,
            editToSearchableFreshness10: {
              immediateHits: freshnessHits,
              latency: summarize(freshnessTotalMs),
            },
          },
        },
        null,
        2,
      ),
    );
  } finally {
    killTree(backend);
  }
}

await main();
