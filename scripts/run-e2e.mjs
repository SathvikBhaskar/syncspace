import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');

const testDbUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';

if (!testDbUrl.includes('syncspace_test')) {
  throw new Error(`Refusing to run E2E against non-test database: ${testDbUrl}`);
}

async function waitForUrl(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting.
    }
    await delay(500);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function killTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

async function main() {
  const backendEnv = {
    ...process.env,
    DATABASE_URL: testDbUrl,
    REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
    REDIS_PORT: process.env.REDIS_PORT ?? '6380',
    REDIS_DB: '1',
    PORT: '3001',
    CORS_ORIGIN: 'http://localhost:5173',
    NODE_ENV: 'development',
    JWT_ACCESS_SECRET: 'test-access-secret-minimum-32-characters-long',
    JWT_REFRESH_SECRET: 'test-refresh-secret-minimum-32-characters-long',
    THROTTLE_LIMIT: '1000',
    THROTTLE_AUTH_LIMIT: '1000',
  };

  console.log('Starting backend against syncspace_test on :3001...');
  const backend = spawn('node', ['dist/main.js'], {
    cwd: backendDir,
    env: backendEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const backendLogs = [];
  const captureBackendLog = (prefix) => (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      backendLogs.push(`${prefix}${trimmed}`);
      if (backendLogs.length > 100) {
        backendLogs.shift();
      }
    }
  };
  backend.stdout.on('data', captureBackendLog('[backend] '));
  backend.stderr.on('data', captureBackendLog('[backend:err] '));

  console.log('Starting frontend Vite dev server on :5173...');
  const frontend = spawn(
    process.platform === 'win32' ? 'cmd.exe' : 'npm',
    process.platform === 'win32'
      ? ['/c', 'npm', 'run', 'dev', '--', '--port', '5173']
      : ['run', 'dev', '--', '--port', '5173'],
    {
      cwd: frontendDir,
      env: { ...process.env, VITE_API_URL: 'http://localhost:3001/api/v1' },
      stdio: 'ignore',
    },
  );

  try {
    await waitForUrl('http://localhost:3001/api/v1/health');
    await waitForUrl('http://localhost:5173');
    console.log('Both servers ready. Executing Playwright E2E tests...');

    const pw = spawn(
      process.platform === 'win32' ? 'cmd.exe' : 'npx',
      process.platform === 'win32'
        ? ['/c', 'npx', 'playwright', 'test']
        : ['playwright', 'test'],
      {
        cwd: frontendDir,
        stdio: 'inherit',
      },
    );

    const exitCode = await new Promise((resolve) => {
      pw.on('close', (code) => resolve(code ?? 1));
    });

    if (exitCode !== 0) {
      if (backendLogs.length > 0) {
        console.error('--- Tail of backend logs ---');
        console.error(backendLogs.join('\n'));
      }
      process.exitCode = exitCode;
    }
  } finally {
    killTree(frontend);
    killTree(backend);
  }
}

await main();
