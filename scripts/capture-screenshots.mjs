import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');
const assetsDir = path.join(rootDir, 'docs', 'assets');
const publicScreenshotsDir = path.join(frontendDir, 'public', 'screenshots');

const requireFromFrontend = createRequire(path.join(frontendDir, 'package.json'));
const { chromium } = requireFromFrontend('playwright');

const testDbUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';

if (!testDbUrl.includes('syncspace_test')) {
  throw new Error(`Refusing UI capture against non-test DB: ${testDbUrl}`);
}

function killTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

async function waitForUrl(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // booting
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function inspectViewportOverflow(page, label, widths) {
  const results = [];
  for (const width of widths) {
    const height = width <= 420 ? 844 : 900;
    await page.setViewportSize({ width, height });
    await delay(120);
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      overflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    results.push({ label, width, ...metrics });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return results;
}

async function main() {
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(publicScreenshotsDir, { recursive: true });

  // Reset and seed deterministic demo workspace in syncspace_test.
  const seedOut = spawnSync(process.execPath, [path.join(__dirname, 'seed-demo.mjs'), '--test', '--reset'], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  if (seedOut.status !== 0) {
    throw new Error(`seed-demo failed:\n${seedOut.stdout}\n${seedOut.stderr}`);
  }
  const seeded = JSON.parse(seedOut.stdout);

  const backend = spawn(process.execPath, ['dist/main.js'], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
      REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
      REDIS_PORT: process.env.REDIS_PORT ?? '6380',
      REDIS_DB: '1',
      PORT: '3001',
      CORS_ORIGIN: 'http://localhost:4174',
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      JWT_ACCESS_SECRET: 'demo-capture-access-secret-min-32-chars',
      JWT_REFRESH_SECRET: 'demo-capture-refresh-secret-min-32-chars',
      THROTTLE_LIMIT: '1000',
      THROTTLE_AUTH_LIMIT: '1000',
    },
    stdio: 'ignore',
  });

  const feOrigin = 'http://localhost:4174';
  const preview = spawn('npm', ['run', 'preview', '--', '--port', '4174', '--strictPort'], {
    cwd: frontendDir,
    shell: true,
    stdio: 'ignore',
  });

  let browser;
  const consoleErrors = [];
  const overflowChecks = [];

  try {
    await waitForUrl('http://127.0.0.1:3001/api/v1/health');
    await waitForUrl(feOrigin);

    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
    });

    const widths = [360, 390, 768, 1024, 1440, 1920];

    // 1. Landing, Login, Register (anon)
    await page.goto(`${feOrigin}/`, { waitUntil: 'networkidle' });
    overflowChecks.push(...(await inspectViewportOverflow(page, 'LandingPage', widths)));

    await page.goto(`${feOrigin}/login`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(assetsDir, 'login.png') });
    overflowChecks.push(...(await inspectViewportOverflow(page, 'LoginPage', widths)));

    await page.goto(`${feOrigin}/register`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(assetsDir, 'register.png') });
    overflowChecks.push(...(await inspectViewportOverflow(page, 'RegisterPage', widths)));

    // 2. Sign in as Demo Owner
    await page.goto(`${feOrigin}/login`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email').fill('owner@syncspace.demo');
    await page.getByLabel('Password', { exact: true }).fill('SyncSpaceDemo1!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(`**/workspaces/${seeded.workspaceId}`);
    await page.waitForLoadState('networkidle');
    await delay(300);

    // Overview / Workspace Dashboard
    await page.screenshot({ path: path.join(assetsDir, 'workspace-dashboard.png') });
    overflowChecks.push(...(await inspectViewportOverflow(page, 'WorkspaceOverviewPage', widths)));

    // Document Editor + Version History
    await page.goto(`${feOrigin}/workspaces/${seeded.workspaceId}/documents/${seeded.handbookId}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('.ProseMirror');
    await delay(500);
    await page.screenshot({ path: path.join(assetsDir, 'collaborative-editor.png') });
    fs.copyFileSync(
      path.join(assetsDir, 'collaborative-editor.png'),
      path.join(publicScreenshotsDir, 'collaborative-editor.png'),
    );
    overflowChecks.push(...(await inspectViewportOverflow(page, 'DocumentEditorPage', widths)));

    await page.getByRole('button', { name: 'History' }).click();
    await delay(300);
    await page.screenshot({ path: path.join(assetsDir, 'version-history.png') });
    await page.getByRole('button', { name: 'Close version history' }).click();

    // Kanban Board + Task Detail Drawer
    await page.goto(`${feOrigin}/workspaces/${seeded.workspaceId}/boards/${seeded.boardId}`, {
      waitUntil: 'networkidle',
    });
    await delay(400);
    await page.screenshot({ path: path.join(assetsDir, 'kanban-board.png') });
    fs.copyFileSync(
      path.join(assetsDir, 'kanban-board.png'),
      path.join(publicScreenshotsDir, 'kanban-board.png'),
    );
    overflowChecks.push(...(await inspectViewportOverflow(page, 'BoardDetailPage', widths)));

    await page.getByText('Tighten micro-batch persistence telemetry').first().click();
    await delay(300);
    await page.screenshot({ path: path.join(assetsDir, 'task-details.png') });
    await page.getByRole('button', { name: 'Close task details' }).click();

    // Command Search (Ctrl+K)
    await page.keyboard.press('Control+k');
    const searchInput = page.getByLabel('Search workspace documents, boards, and tasks');
    await searchInput.fill('durability');
    await delay(400);
    await page.screenshot({ path: path.join(assetsDir, 'command-search.png') });
    await page.keyboard.press('Escape');

    // Notifications, Members, Settings, Profile
    await page.goto(`${feOrigin}/workspaces/${seeded.workspaceId}/notifications`, {
      waitUntil: 'networkidle',
    });
    await delay(300);
    await page.screenshot({ path: path.join(assetsDir, 'notifications.png') });
    overflowChecks.push(...(await inspectViewportOverflow(page, 'NotificationsPage', widths)));

    await page.goto(`${feOrigin}/workspaces/${seeded.workspaceId}/members`, {
      waitUntil: 'networkidle',
    });
    await delay(250);
    await page.screenshot({ path: path.join(assetsDir, 'team-members.png') });
    overflowChecks.push(...(await inspectViewportOverflow(page, 'WorkspaceMembersPage', widths)));

    await page.goto(`${feOrigin}/workspaces/${seeded.workspaceId}/settings`, {
      waitUntil: 'networkidle',
    });
    await delay(250);
    overflowChecks.push(...(await inspectViewportOverflow(page, 'WorkspaceSettingsPage', widths)));

    await page.goto(`${feOrigin}/profile`, { waitUntil: 'networkidle' });
    await delay(250);
    overflowChecks.push(...(await inspectViewportOverflow(page, 'ProfileSettingsPage', widths)));

    // Mobile capture at 390x844 on workspace dashboard
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${feOrigin}/workspaces/${seeded.workspaceId}`, { waitUntil: 'networkidle' });
    await delay(300);
    await page.screenshot({ path: path.join(assetsDir, 'mobile-workspace.png') });

    // Finally capture Landing page (anonymous context) after screenshots are populated cleanly
    const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(`${feOrigin}/`, { waitUntil: 'networkidle' });
    await delay(300);
    await anonPage.screenshot({ path: path.join(assetsDir, 'landing.png') });
    await anonCtx.close();

    const overflowing = overflowChecks.filter((r) => r.overflowPx > 1);
    console.log(
      JSON.stringify(
        {
          status: overflowing.length === 0 && consoleErrors.length === 0 ? 'CLEAN' : 'ISSUES_FOUND',
          totalChecks: overflowChecks.length,
          overflowCount: overflowing.length,
          overflowing,
          consoleErrorCount: consoleErrors.length,
          consoleErrors,
          capturedFiles: fs.readdirSync(assetsDir),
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

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
