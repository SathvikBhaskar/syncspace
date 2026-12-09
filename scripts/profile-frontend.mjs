import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');
const distAssetsDir = path.join(frontendDir, 'dist', 'assets');

const requireFromFrontend = createRequire(path.join(frontendDir, 'package.json'));
const { chromium } = requireFromFrontend('playwright');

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

async function waitForUrl(url, timeoutMs = 25_000) {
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

function inspectDistAssets() {
  const files = readdirSync(distAssetsDir).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
  const jsFiles = [];
  const cssFiles = [];
  for (const file of files) {
    const full = path.join(distAssetsDir, file);
    const buf = readFileSync(full);
    const rawBytes = statSync(full).size;
    const gzipBytes = zlib.gzipSync(buf).byteLength;
    const entry = {
      file,
      rawKb: Number((rawBytes / 1024).toFixed(2)),
      gzipKb: Number((gzipBytes / 1024).toFixed(2)),
      rawBytes,
      gzipBytes,
    };
    if (file.endsWith('.js')) jsFiles.push(entry);
    else cssFiles.push(entry);
  }
  return {
    jsFiles: jsFiles.sort((a, b) => b.rawBytes - a.rawBytes),
    cssFiles: cssFiles.sort((a, b) => b.rawBytes - a.rawBytes),
    totalJsRawKb: Number((jsFiles.reduce((s, f) => s + f.rawBytes, 0) / 1024).toFixed(2)),
    totalJsGzipKb: Number((jsFiles.reduce((s, f) => s + f.gzipBytes, 0) / 1024).toFixed(2)),
    totalCssRawKb: Number((cssFiles.reduce((s, f) => s + f.rawBytes, 0) / 1024).toFixed(2)),
    totalCssGzipKb: Number((cssFiles.reduce((s, f) => s + f.gzipBytes, 0) / 1024).toFixed(2)),
  };
}

async function measureRoute(context, origin, routePath, waitSelector, assetMap) {
  const page = await context.newPage();
  const loadedJs = new Set();
  const loadedCss = new Set();

  page.on('response', (res) => {
    const url = res.url();
    if (!url.startsWith(`${origin}/assets/`)) return;
    const fileName = url.split('/assets/')[1]?.split('?')[0];
    if (!fileName) return;
    if (fileName.endsWith('.js')) loadedJs.add(fileName);
    if (fileName.endsWith('.css')) loadedCss.add(fileName);
  });

  // Setup LCP observer before navigation.
  await page.addInitScript(() => {
    window.__lcpMs = null;
    try {
      const po = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) window.__lcpMs = last.startTime;
      });
      po.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      // Ignore if unsupported.
    }
  });

  const t0 = performance.now();
  await page.goto(`${origin}${routePath}`, { waitUntil: 'networkidle' });
  await page.waitForSelector(waitSelector, { timeout: 15_000 });
  const renderReadyMs = Number((performance.now() - t0).toFixed(2));
  await delay(150);

  const timings = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const longTasks = performance.getEntriesByType('longtask') || [];
    return {
      domContentLoadedMs: nav ? Number(nav.domContentLoadedEventEnd.toFixed(2)) : null,
      loadMs: nav ? Number(nav.loadEventEnd.toFixed(2)) : null,
      lcpMs: typeof window.__lcpMs === 'number' ? Number(window.__lcpMs.toFixed(2)) : null,
      longTaskCount: longTasks.length,
    };
  });

  let jsRawBytes = 0;
  let jsGzipBytes = 0;
  for (const name of loadedJs) {
    const info = assetMap.get(name);
    if (info) {
      jsRawBytes += info.rawBytes;
      jsGzipBytes += info.gzipBytes;
    }
  }

  let cssRawBytes = 0;
  let cssGzipBytes = 0;
  for (const name of loadedCss) {
    const info = assetMap.get(name);
    if (info) {
      cssRawBytes += info.rawBytes;
      cssGzipBytes += info.gzipBytes;
    }
  }

  await page.close();

  return {
    route: routePath,
    jsRequests: loadedJs.size,
    jsChunks: Array.from(loadedJs).sort(),
    jsRawKb: Number((jsRawBytes / 1024).toFixed(2)),
    jsGzipKb: Number((jsGzipBytes / 1024).toFixed(2)),
    cssRequests: loadedCss.size,
    cssRawKb: Number((cssRawBytes / 1024).toFixed(2)),
    cssGzipKb: Number((cssGzipBytes / 1024).toFixed(2)),
    renderReadyMs,
    ...timings,
  };
}

async function main() {
  const apiBase = 'http://localhost:3001/api/v1';
  const feOrigin = 'http://localhost:4173';

  const distSummary = inspectDistAssets();
  const assetMap = new Map();
  for (const f of [...distSummary.jsFiles, ...distSummary.cssFiles]) {
    assetMap.set(f.file, f);
  }

  const backend = spawn('node', ['dist/main.js'], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
      REDIS_HOST: 'localhost',
      REDIS_PORT: '6380',
      REDIS_DB: '1',
      PORT: '3001',
      CORS_ORIGIN: feOrigin,
      NODE_ENV: 'development',
      JWT_ACCESS_SECRET: 'benchmark-access-secret-minimum-32-characters',
      JWT_REFRESH_SECRET: 'benchmark-refresh-secret-minimum-32-characters',
      THROTTLE_LIMIT: '10000',
      THROTTLE_AUTH_LIMIT: '10000',
    },
    stdio: 'ignore',
  });

  const preview = spawn(
    process.platform === 'win32' ? 'cmd.exe' : 'npx',
    process.platform === 'win32'
      ? ['/c', 'npx', 'vite', 'preview', '--port', '4173', '--strictPort']
      : ['vite', 'preview', '--port', '4173', '--strictPort'],
    {
      cwd: frontendDir,
      stdio: 'ignore',
    },
  );

  let browser;
  try {
    await Promise.all([waitForUrl(`${apiBase}/health`), waitForUrl(feOrigin)]);

    browser = await chromium.launch({ headless: true });

    // 1. Cold unauthenticated /login route measurement (separate clean context).
    const anonCtx = await browser.newContext();
    const landingMetrics = await measureRoute(
      anonCtx,
      feOrigin,
      '/',
      'main h1',
      assetMap,
    );
    const loginMetrics = await measureRoute(
      anonCtx,
      feOrigin,
      '/login',
      'form',
      assetMap,
    );
    await anonCtx.close();

    // 2. Register user & seed workspace + doc + board via authenticated context.
    const authCtx = await browser.newContext();
    const regPage = await authCtx.newPage();
    const uniq = Date.now().toString(36);
    await regPage.goto(`${feOrigin}/register`, { waitUntil: 'networkidle' });
    await regPage.fill('input[type="text"]', 'Bundle Profiler');
    await regPage.fill('input[type="email"]', `feprof-${uniq}@example.com`);
    await regPage.fill('input[type="password"]', 'BenchPassword1!');
    await regPage.click('button[type="submit"]');
    await regPage.waitForURL('**/workspaces');

    const { wsId, docId, boardId } = await regPage.evaluate(async (api) => {
      const refreshRes = await fetch(`${api}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SyncSpace' },
      });
      const session = await refreshRes.json();
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.accessToken}`,
      };
      const wsRes = await fetch(`${api}/workspaces`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'FE Profile WS' }),
      });
      const ws = await wsRes.json();
      const docRes = await fetch(`${api}/workspaces/${ws.id}/documents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'FE Profile Doc' }),
      });
      const doc = await docRes.json();
      const boardRes = await fetch(`${api}/workspaces/${ws.id}/boards`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'FE Profile Board' }),
      });
      const board = await boardRes.json();
      return { wsId: ws.id, docId: doc.id, boardId: board.id };
    }, apiBase);
    await regPage.close();

    const dashboardMetrics = await measureRoute(
      authCtx,
      feOrigin,
      `/workspaces/${wsId}`,
      'main',
      assetMap,
    );
    const editorMetrics = await measureRoute(
      authCtx,
      feOrigin,
      `/workspaces/${wsId}/documents/${docId}`,
      '.ProseMirror',
      assetMap,
    );
    const boardMetrics = await measureRoute(
      authCtx,
      feOrigin,
      `/workspaces/${wsId}/boards/${boardId}`,
      'main',
      assetMap,
    );

    await authCtx.close();

    console.log(
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          distBuild: {
            totalJsRawKb: distSummary.totalJsRawKb,
            totalJsGzipKb: distSummary.totalJsGzipKb,
            totalCssRawKb: distSummary.totalCssRawKb,
            totalCssGzipKb: distSummary.totalCssGzipKb,
            jsChunkCount: distSummary.jsFiles.length,
            chunks: distSummary.jsFiles.map((f) => ({
              file: f.file,
              rawKb: f.rawKb,
              gzipKb: f.gzipKb,
            })),
          },
          routes: [landingMetrics, loginMetrics, dashboardMetrics, editorMetrics, boardMetrics],
        },
        null,
        2,
      ),
    );
  } finally {
    if (browser) await browser.close();
    killTree(preview);
    killTree(backend);
  }
}

await main();
