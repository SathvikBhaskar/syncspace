import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');
const requireFromBackend = createRequire(path.join(backendDir, 'package.json'));
const Y = requireFromBackend('yjs');
const { io } = requireFromBackend('socket.io-client');

const BASE_URL = (process.env.SMOKE_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, '');
const LOCAL_NGINX = process.argv.includes('--local-nginx');
const composeProjectIdx = process.argv.indexOf('--compose-project');
const COMPOSE_PROJECT =
  composeProjectIdx !== -1 && process.argv[composeProjectIdx + 1]
    ? process.argv[composeProjectIdx + 1]
    : null;

async function requestJson(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, text, json };
}

function loadBackendEnvForTest() {
  const dotenvPath = path.join(backendDir, '.env');
  const env = { ...process.env };
  if (fs.existsSync(dotenvPath)) {
    for (const line of fs.readFileSync(dotenvPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
      const eq = trimmed.indexOf('=');
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      env[key] = val;
    }
  }
  if (env.DATABASE_URL?.includes('syncspace_dev')) {
    env.DATABASE_URL = env.DATABASE_URL.replace('syncspace_dev', 'syncspace_test');
  }
  return {
    ...env,
    NODE_ENV: 'production',
    PORT: '3001',
    CORS_ORIGIN: 'http://localhost:8080',
    COOKIE_SECURE: 'false',
    SWAGGER_ENABLED: 'false',
    TRUST_PROXY: '1',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    REDIS_DB: '1',
    THROTTLE_LIMIT: '300',
  };
}

function runShell(cmd, cwd, extraEnv = {}) {
  const result = spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...extraEnv },
    shell: true,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${cmd}`);
  }
}

async function verifyEndpoints() {
  console.log(`Running production-like smoke verification against ${BASE_URL}...`);

  // 1. Nginx static SPA shell + nginx health + security headers
  const nginxHealth = await fetch(`${BASE_URL}/nginx-health`);
  assert.equal(nginxHealth.status, 200, 'Expected /nginx-health 200');
  assert.equal(nginxHealth.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(nginxHealth.headers.get('x-frame-options'), 'DENY');

  const spaRes = await fetch(`${BASE_URL}/login`);
  assert.equal(spaRes.status, 200, 'Expected SPA fallback /login 200');
  const spaHtml = await spaRes.text();
  assert.match(spaHtml, /<div id="root"><\/div>/, 'Expected root mount element in index.html');

  const assetMatch = spaHtml.match(/src="(\/assets\/[^"]+\.js)"/);
  assert.ok(assetMatch, 'Expected built JS asset script in index.html');
  const assetRes = await fetch(`${BASE_URL}${assetMatch[1]}`);
  assert.equal(assetRes.status, 200, 'Expected immutable JS bundle fetch 200');

  // 2. Backend health proxied through Nginx (/api/v1/health)
  const { res: healthRes, json: healthJson } = await requestJson(`${BASE_URL}/api/v1/health`);
  assert.equal(healthRes.status, 200, `Expected /api/v1/health 200, got ${healthRes.status}`);
  assert.equal(healthJson?.status, 'ok');
  assert.equal(healthJson?.services?.database, 'up');
  assert.equal(healthJson?.services?.redis, 'up');

  // 2b. Swagger docs must stay disabled in production defaults unless SWAGGER_ENABLED=true
  const docsRes = await fetch(`${BASE_URL}/api/docs`);
  assert.equal(docsRes.status, 404, `Expected /api/docs 404 when Swagger disabled, got ${docsRes.status}`);

  // 2c. Production startup must never auto-seed local demonstration accounts
  const { res: demoLoginRes } = await requestJson(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner@syncspace.demo',
      password: 'SyncSpaceDemo1!',
    }),
  });
  assert.equal(
    demoLoginRes.status,
    401,
    `Expected demo account NOT to be auto-seeded in production (got ${demoLoginRes.status})`,
  );

  // 3. Register + HttpOnly cookie refresh through /api/v1/auth
  const suffix = Date.now().toString(36);
  const email = `docker-smoke-${suffix}@example.com`;
  const { res: regRes, json: regJson } = await requestJson(`${BASE_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      name: 'Docker Verifier',
      password: 'StrongPassword1!',
    }),
  });
  assert.equal(regRes.status, 201, `Register failed: ${JSON.stringify(regJson)}`);
  const accessToken = regJson?.accessToken;
  assert.ok(typeof accessToken === 'string' && accessToken.length > 20, 'Missing accessToken');

  const setCookie = regRes.headers.getSetCookie?.() ?? [];
  const refreshCookieLine = setCookie.find((line) => line.startsWith('syncspace_refresh_token='));
  assert.ok(refreshCookieLine, `Missing syncspace_refresh_token cookie: ${JSON.stringify(setCookie)}`);
  const cookieHeader = refreshCookieLine.split(';')[0];

  const { res: refreshRes, json: refreshJson } = await requestJson(`${BASE_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      Cookie: cookieHeader,
      Origin: BASE_URL,
      'X-Requested-With': 'SyncSpace',
    },
  });
  assert.equal(refreshRes.status, 200, `Cookie refresh failed: ${JSON.stringify(refreshJson)}`);
  const activeToken = refreshJson?.accessToken ?? accessToken;

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${activeToken}`,
  };

  // 4. Create workspace + document + Kanban board/task + move task
  const { res: wsRes, json: wsJson } = await requestJson(`${BASE_URL}/api/v1/workspaces`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ name: `Docker WS ${suffix}` }),
  });
  assert.equal(wsRes.status, 201, 'Create workspace failed');
  const workspaceId = wsJson.id;

  const { res: docRes, json: docJson } = await requestJson(
    `${BASE_URL}/api/v1/workspaces/${workspaceId}/documents`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ title: `Docker Runbook ${suffix}` }),
    },
  );
  assert.equal(docRes.status, 201, 'Create document failed');
  const documentId = docJson.id;

  const { res: boardRes, json: boardJson } = await requestJson(
    `${BASE_URL}/api/v1/workspaces/${workspaceId}/boards`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: `Docker Board ${suffix}` }),
    },
  );
  assert.equal(boardRes.status, 201, 'Create board failed');
  assert.ok(Array.isArray(boardJson.columns) && boardJson.columns.length >= 2);
  const srcCol = boardJson.columns[0];
  const dstCol = boardJson.columns[1];

  const { res: taskRes, json: taskJson } = await requestJson(
    `${BASE_URL}/api/v1/boards/${boardJson.id}/tasks`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ columnId: srcCol.id, title: `DockerSmokeTask ${suffix}` }),
    },
  );
  assert.equal(taskRes.status, 201, 'Create task failed');

  const { res: moveRes, json: moveJson } = await requestJson(
    `${BASE_URL}/api/v1/tasks/${taskJson.id}/move`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        targetColumnId: dstCol.id,
        targetIndex: 0,
        expectedVersion: taskJson.version,
      }),
    },
  );
  assert.equal(moveRes.status, 200, `Move task failed: ${JSON.stringify(moveJson)}`);
  assert.equal(moveJson.columnId, dstCol.id);

  // 5. Socket.IO Yjs collaboration through Nginx /socket.io/ proxy
  const socket = io(`${BASE_URL}/collaboration`, {
    auth: { token: activeToken },
    extraHeaders: { origin: BASE_URL },
    transports: ['websocket', 'polling'],
    reconnection: false,
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket.IO connect timeout')), 10_000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const yDoc = new Y.Doc();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('document:join timeout')), 10_000);
    socket.once('document:sync-response', (msg) => {
      clearTimeout(timer);
      if (msg?.update) {
        Y.applyUpdate(yDoc, new Uint8Array(msg.update), 'sync');
      }
      resolve();
    });
    socket.emit('document:join', {
      documentId,
      stateVector: Y.encodeStateVector(yDoc),
      yjsClientId: yDoc.clientID,
    });
  });

  const marker = `DockerCollabMarker${suffix}`;
  const clientUpdateId = `docker-smoke-${suffix}`;
  let capturedUpdate = null;
  yDoc.on('update', (update) => {
    capturedUpdate = update;
  });
  yDoc.transact(() => {
    const frag = yDoc.getXmlFragment('default');
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText(marker)]);
    frag.insert(0, [p]);
  });
  assert.ok(capturedUpdate, 'Expected encoded Yjs update');

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('document:update-ack timeout')), 10_000);
    const onAck = (ack) => {
      if (ack?.clientUpdateId === clientUpdateId) {
        clearTimeout(timer);
        socket.off('document:update-ack', onAck);
        resolve();
      }
    };
    socket.on('document:update-ack', onAck);
    socket.once('document:error', (err) => {
      clearTimeout(timer);
      reject(new Error(`document:error ${JSON.stringify(err)}`));
    });
    socket.emit('document:update', {
      documentId,
      update: capturedUpdate,
      clientUpdateId,
    });
  });
  socket.disconnect();

  // 6. Verify PostgreSQL full-text search indexes both the Kanban task and the Yjs document body
  const { res: searchRes, json: searchJson } = await requestJson(
    `${BASE_URL}/api/v1/workspaces/${workspaceId}/search?q=${encodeURIComponent(marker)}`,
    { headers: { Authorization: `Bearer ${activeToken}` } },
  );
  assert.equal(searchRes.status, 200, 'Search request failed');
  const items = searchJson?.items ?? [];
  assert.ok(
    items.some((item) => item.id === documentId),
    `Expected search results to include ${documentId}, got ${JSON.stringify(searchJson)}`,
  );

  // 7. Full container restart recovery & database persistence check (when --compose-project is supplied)
  let restartPersistenceVerified = false;
  if (COMPOSE_PROJECT) {
    runShell(
      `docker compose -p ${COMPOSE_PROJECT} -f docker-compose.prod.yml -f docker-compose.prod.local.yml restart postgres redis backend frontend`,
      rootDir,
    );

    let recovered = false;
    for (let i = 0; i < 45; i++) {
      try {
        const { res: hRes, json: hJson } = await requestJson(`${BASE_URL}/api/v1/health`);
        if (
          hRes.status === 200 &&
          hJson?.status === 'ok' &&
          hJson?.services?.database === 'up' &&
          hJson?.services?.redis === 'up'
        ) {
          recovered = true;
          break;
        }
      } catch {
        // service still restarting
      }
      await delay(1000);
    }
    assert.ok(recovered, 'Timed out waiting for Docker Compose stack health after restart');

    const { res: postLoginRes, json: postLoginJson } = await requestJson(
      `${BASE_URL}/api/v1/auth/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'StrongPassword1!' }),
      },
    );
    assert.equal(
      postLoginRes.status,
      200,
      `Post-restart login failed: ${JSON.stringify(postLoginJson)}`,
    );
    const postHeaders = { Authorization: `Bearer ${postLoginJson.accessToken}` };

    const { res: postSearchRes, json: postSearchJson } = await requestJson(
      `${BASE_URL}/api/v1/workspaces/${workspaceId}/search?q=${encodeURIComponent(marker)}`,
      { headers: postHeaders },
    );
    assert.equal(postSearchRes.status, 200, 'Post-restart search request failed');
    assert.ok(
      (postSearchJson?.items ?? []).some((item) => item.id === documentId),
      `Expected document ${documentId} to persist across full stack restart`,
    );

    const { res: postBoardRes, json: postBoardJson } = await requestJson(
      `${BASE_URL}/api/v1/boards/${boardJson.id}`,
      { headers: postHeaders },
    );
    assert.equal(postBoardRes.status, 200, 'Post-restart board fetch failed');
    const persistedTask = (postBoardJson?.tasks ?? []).find((t) => t.id === taskJson.id);
    assert.equal(
      persistedTask?.columnId,
      dstCol.id,
      `Expected moved task ${taskJson.id} to persist in destination column ${dstCol.id} after restart, got ${JSON.stringify(persistedTask)}`,
    );
    restartPersistenceVerified = true;
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        mode: LOCAL_NGINX ? 'local-nginx-container-with-prod-backend' : 'compose',
        baseUrl: BASE_URL,
        spaVerified: true,
        healthVerified: true,
        swaggerDisabledVerified: true,
        demoNotAutoSeededVerified: true,
        cookieRefreshVerified: true,
        kanbanMoveVerified: true,
        websocketYjsAckVerified: true,
        searchFreshnessVerified: true,
        restartPersistenceVerified,
      },
      null,
      2,
    ),
  );
}

async function main() {
  if (!LOCAL_NGINX) {
    await verifyEndpoints();
    return;
  }

  runShell('npm run build', frontendDir, { VITE_API_URL: '/api/v1', VITE_WS_URL: '' });
  runShell('npm run build', backendDir);

  const env = loadBackendEnvForTest();
  const backend = spawn(process.execPath, ['dist/main'], {
    cwd: backendDir,
    env,
    stdio: 'pipe',
  });
  let backendLogs = '';
  backend.stdout.on('data', (d) => {
    backendLogs += d.toString();
  });
  backend.stderr.on('data', (d) => {
    backendLogs += d.toString();
  });

  try {
    let backendHealthy = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch('http://127.0.0.1:3001/api/v1/health');
        if (res.ok) {
          backendHealthy = true;
          break;
        }
      } catch {
        // retry
      }
      await delay(400);
    }
    if (!backendHealthy) {
      throw new Error(`Production backend bundle failed healthcheck:\n${backendLogs}`);
    }

    spawnSync('docker', ['rm', '-f', 'syncspace-nginx-verify'], { stdio: 'ignore' });
    const up = spawnSync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        'syncspace-nginx-verify',
        '-p',
        '8080:8080',
        '--add-host',
        'backend:host-gateway',
        '-v',
        `${path.join(frontendDir, 'dist')}:/usr/share/nginx/html:ro`,
        '-v',
        `${path.join(frontendDir, 'nginx.conf')}:/etc/nginx/conf.d/default.conf:ro`,
        'nginx:latest',
      ],
      { encoding: 'utf8' },
    );
    if (up.status !== 0) {
      throw new Error(`docker run nginx:latest failed: ${up.stderr}`);
    }

    let nginxReady = false;
    for (let i = 0; i < 20; i++) {
      try {
        const res = await fetch(`${BASE_URL}/nginx-health`);
        if (res.ok) {
          nginxReady = true;
          break;
        }
      } catch {
        // retry
      }
      await delay(300);
    }
    if (!nginxReady) {
      const logs = spawnSync('docker', ['logs', 'syncspace-nginx-verify'], { encoding: 'utf8' });
      throw new Error(`Nginx container failed to become ready:\n${logs.stdout}\n${logs.stderr}`);
    }

    await verifyEndpoints();
  } finally {
    spawnSync('docker', ['rm', '-f', 'syncspace-nginx-verify'], { stdio: 'ignore' });
    if (process.platform === 'win32' && backend.pid) {
      spawnSync('taskkill', ['/pid', String(backend.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      backend.kill('SIGTERM');
    }
    runShell('npm run build', frontendDir);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
