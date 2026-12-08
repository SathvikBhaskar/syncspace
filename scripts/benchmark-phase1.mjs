import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');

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
    await delay(400);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function summarize(samplesMs) {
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

async function timeRequest(url, init) {
  const start = performance.now();
  const res = await fetch(url, init);
  const elapsed = performance.now() - start;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Request ${url} failed (${res.status}): ${text}`);
  }
  return { elapsed, body: await res.json() };
}

async function main() {
  const baseUrl = 'http://127.0.0.1:3001/api/v1';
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
    stdio: 'pipe',
  });

  try {
    await waitForHealth(`${baseUrl}/health`);

    const unique = Date.now().toString(36);
    const email = `bench-${unique}@example.com`;
    const password = 'BenchPassword1!';

    const reg = await timeRequest(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bench User', email, password }),
    });
    const token = reg.body.accessToken;

    // Warm-up
    await timeRequest(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    // 1. Login latency (15 iterations; Argon2id intentionally CPU-bound)
    const loginSamples = [];
    for (let i = 0; i < 15; i++) {
      const r = await timeRequest(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      loginSamples.push(r.elapsed);
    }

    // 2. GET /auth/me latency (50 iterations)
    const meSamples = [];
    for (let i = 0; i < 50; i++) {
      const r = await timeRequest(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      meSamples.push(r.elapsed);
    }

    // 3. POST /workspaces latency (20 iterations)
    const wsCreateSamples = [];
    let sampleWorkspaceId = '';
    for (let i = 0; i < 20; i++) {
      const r = await timeRequest(`${baseUrl}/workspaces`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: `Bench WS ${i}` }),
      });
      wsCreateSamples.push(r.elapsed);
      if (i === 0) sampleWorkspaceId = r.body.id;
    }

    // 4. GET /workspaces listing latency (50 iterations)
    const wsListSamples = [];
    for (let i = 0; i < 50; i++) {
      const r = await timeRequest(`${baseUrl}/workspaces`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      wsListSamples.push(r.elapsed);
    }

    // 5. GET /workspaces/:id RBAC-guarded endpoint latency (50 iterations)
    const wsRbacSamples = [];
    for (let i = 0; i < 50; i++) {
      const r = await timeRequest(`${baseUrl}/workspaces/${sampleWorkspaceId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      wsRbacSamples.push(r.elapsed);
    }

    // 6. Concurrent burst: 10 parallel clients x 5 rounds on RBAC-guarded workspace GET
    const concurrentBatchSamples = [];
    const concurrentPerReqSamples = [];
    for (let round = 0; round < 5; round++) {
      const roundStart = performance.now();
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          timeRequest(`${baseUrl}/workspaces/${sampleWorkspaceId}`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ),
      );
      concurrentBatchSamples.push(performance.now() - roundStart);
      for (const item of results) concurrentPerReqSamples.push(item.elapsed);
    }

    // Sample backend RSS/working set on Windows/POSIX via Node process or PS
    let backendMemoryMb = null;
    if (process.platform === 'win32') {
      const memOut = spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `(Get-Process -Id ${backend.pid}).WorkingSet64 / 1MB`,
        ],
        { encoding: 'utf8' },
      );
      const parsed = Number.parseFloat(memOut.stdout.trim());
      if (!Number.isNaN(parsed)) backendMemoryMb = Number(parsed.toFixed(2));
    }

    const report = {
      timestamp: new Date().toISOString(),
      environment: {
        os: `${os.type()} ${os.release()} (${os.arch()})`,
        cpus: `${os.cpus()[0]?.model ?? 'unknown'} x ${os.cpus().length}`,
        totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
        nodeVersion: process.version,
        backendPidWorkingSetMb: backendMemoryMb,
      },
      results: {
        postAuthLogin_15x: summarize(loginSamples),
        getAuthMe_50x: summarize(meSamples),
        postWorkspaces_20x: summarize(wsCreateSamples),
        getWorkspacesList_50x: summarize(wsListSamples),
        getWorkspaceRbac_50x: summarize(wsRbacSamples),
        concurrent10x5_perRequest: summarize(concurrentPerReqSamples),
        concurrent10x5_batchWallTime: summarize(concurrentBatchSamples),
      },
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    killTree(backend);
  }
}

await main();
