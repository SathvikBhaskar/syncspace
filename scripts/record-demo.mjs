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

const requireFromFrontend = createRequire(path.join(frontendDir, 'package.json'));
const { chromium } = requireFromFrontend('playwright');

const testDbUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';

if (!testDbUrl.includes('syncspace_test')) {
  throw new Error(`Refusing demo recording against non-test DB: ${testDbUrl}`);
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

async function main() {
  fs.mkdirSync(assetsDir, { recursive: true });
  const seedOut = spawnSync(
    process.execPath,
    [path.join(__dirname, 'seed-demo.mjs'), '--test', '--reset'],
    { cwd: rootDir, encoding: 'utf8' },
  );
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
      CORS_ORIGIN: 'http://localhost:4175',
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      JWT_ACCESS_SECRET: 'demo-record-access-secret-min-32-chars',
      JWT_REFRESH_SECRET: 'demo-record-refresh-secret-min-32-chars',
      THROTTLE_LIMIT: '1000',
      THROTTLE_AUTH_LIMIT: '1000',
    },
    stdio: 'ignore',
  });

  const feOrigin = 'http://localhost:4175';
  const preview = spawn('npm', ['run', 'preview', '--', '--port', '4175', '--strictPort'], {
    cwd: frontendDir,
    shell: true,
    stdio: 'ignore',
  });

  let browser;
  const videoTmpDir = path.join(rootDir, 'frontend', 'test-results', 'demo-video-tmp');
  fs.mkdirSync(videoTmpDir, { recursive: true });

  try {
    await waitForUrl('http://127.0.0.1:3001/api/v1/health');
    await waitForUrl(feOrigin);

    browser = await chromium.launch({ headless: true });

    // Primary recorded session (Owner: Alex Rivera)
    const ctxOwner = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: videoTmpDir, size: { width: 1280, height: 720 } },
    });
    const pageOwner = await ctxOwner.newPage();

    // Secondary collaborating peer (Admin: Maya Patel)
    const ctxPeer = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pagePeer = await ctxPeer.newPage();

    const startTime = Date.now();

    // 1. Open landing & sign in as Demo Owner + Peer
    await pageOwner.goto(`${feOrigin}/`, { waitUntil: 'networkidle' });
    await delay(1000);
    await pageOwner
      .getByRole('navigation', { name: 'Primary actions' })
      .getByRole('link', { name: 'Sign in', exact: true })
      .click();
    await pageOwner.getByLabel('Email').fill('owner@syncspace.demo');
    await pageOwner.getByLabel('Password', { exact: true }).fill('SyncSpaceDemo1!');
    await pageOwner.getByRole('button', { name: 'Sign in' }).click();
    await pageOwner.waitForURL(`**/workspaces/${seeded.workspaceId}`);
    await delay(900);

    await pagePeer.goto(`${feOrigin}/login`, { waitUntil: 'networkidle' });
    await pagePeer.getByLabel('Email').fill('admin@syncspace.demo');
    await pagePeer.getByLabel('Password', { exact: true }).fill('SyncSpaceDemo1!');
    await pagePeer.getByRole('button', { name: 'Sign in' }).click();
    await pagePeer.waitForURL(`**/workspaces/${seeded.workspaceId}`);

    // 2. Simultaneous Yjs editing in Engineering Handbook
    const docUrl = `${feOrigin}/workspaces/${seeded.workspaceId}/documents/${seeded.handbookId}`;
    await pageOwner.goto(docUrl, { waitUntil: 'networkidle' });
    await pagePeer.goto(docUrl, { waitUntil: 'networkidle' });
    await pageOwner.waitForSelector('.ProseMirror');
    await pagePeer.waitForSelector('.ProseMirror');
    await delay(800);

    await pageOwner.locator('.ProseMirror').click();
    await pageOwner.locator('.ProseMirror').press('End');
    await pageOwner.keyboard.press('Enter');
    await pageOwner.locator('.ProseMirror').pressSequentially('Live edit from Alex during walkthrough. ', {
      delay: 35,
    });
    await delay(600);

    await pagePeer.locator('.ProseMirror').click();
    await pagePeer.locator('.ProseMirror').press('End');
    await pagePeer.locator('.ProseMirror').pressSequentially('Confirmed peer delta from Maya.', {
      delay: 35,
    });
    await delay(900);

    // 3. Offline disconnect + reconnect convergence
    await ctxOwner.setOffline(true);
    await delay(500);
    await pageOwner.locator('.ProseMirror').click();
    await pageOwner.locator('.ProseMirror').press('End');
    await pageOwner.locator('.ProseMirror').pressSequentially(' OfflineQueuedToken', { delay: 35 });
    await delay(700);
    await ctxOwner.setOffline(false);
    await delay(1200);

    // 4. Version snapshot + restore preview
    await pageOwner.getByRole('button', { name: 'History' }).click();
    await delay(800);
    await pageOwner.getByLabel('Save named snapshot').fill('Walkthrough Milestone');
    await pageOwner.getByRole('button', { name: 'Save snapshot' }).click();
    await delay(900);
    await pageOwner.getByRole('button', { name: 'Close version history' }).click();

    // 5. Kanban board live sync + move + search
    const boardUrl = `${feOrigin}/workspaces/${seeded.workspaceId}/boards/${seeded.boardId}`;
    await pagePeer.goto(boardUrl, { waitUntil: 'networkidle' });
    await pageOwner.goto(boardUrl, { waitUntil: 'networkidle' });
    await delay(800);

    const cardMoveSelect = pageOwner.getByLabel('Move task Verify responsive layout at 360px mobile viewport').first();
    await cardMoveSelect.selectOption({ label: 'In Progress' });
    await delay(1000);

    // 6. Ctrl+K global search finds the recently edited CRDT note
    await pageOwner.keyboard.press('Control+k');
    await pageOwner
      .getByLabel('Search workspace documents, boards, and tasks')
      .fill('OfflineQueuedToken');
    await delay(1000);
    await pageOwner.keyboard.press('Escape');
    await delay(500);

    const video = pageOwner.video();
    await ctxPeer.close();
    await ctxOwner.close();

    const rawVideoPath = await video.path();
    const targetVideoPath = path.join(assetsDir, 'demo-walkthrough.webm');
    fs.copyFileSync(rawVideoPath, targetVideoPath);
    const sizeKb = Number((fs.statSync(targetVideoPath).size / 1024).toFixed(1));
    const durationSec = Number(((Date.now() - startTime) / 1000).toFixed(1));

    console.log(
      JSON.stringify(
        {
          status: 'RECORDED',
          file: 'docs/assets/demo-walkthrough.webm',
          sizeKb,
          durationSec,
        },
        null,
        2,
      ),
    );
  } finally {
    if (browser) await browser.close();
    killTree(preview);
    killTree(backend);
    fs.rmSync(videoTmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
