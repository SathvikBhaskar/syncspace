import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { App } from 'supertest/types';
import * as Y from 'yjs';
import { DocumentPersistenceService, extractPlainTextFromYDoc } from '../src/collaboration/document-persistence.service';
import { DocumentRoomManager, MAX_UPDATE_BYTES } from '../src/collaboration/document-room.manager';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { createLiveTestApp, truncateTestDatabase } from './test-db.helper';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 6000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);

    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };

    socket.once(event, handler);
  });
}

describe('Phase 4 Reliability, Shutdown Durability & Fault Recovery (live Postgres + Redis)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let redis: RedisService;
  let roomManager: DocumentRoomManager;
  let persistence: DocumentPersistenceService;
  let baseUrl: string;

  async function seedUserWorkspaceDoc() {
    const uniq = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Rel User', email: `rel-${uniq}@example.com`, password: 'StrongPassword1!' })
      .expect(201);
    const token = reg.body.accessToken as string;
    const userId = reg.body.user.id as string;

    const ws = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Rel WS ${uniq}` })
      .expect(201);

    const doc = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${ws.body.id}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Reliability Doc' })
      .expect(201);

    return { token, userId, workspaceId: ws.body.id as string, documentId: doc.body.id as string };
  }

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    redis = app.get(RedisService);
    roomManager = app.get(DocumentRoomManager);
    persistence = app.get(DocumentPersistenceService);
    const address = app.getHttpServer().listen().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  beforeEach(async () => {
    await truncateTestDatabase(prisma);
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 2, maxBatchSize: 64 });
  });

  afterAll(async () => {
    await new Promise((r) => setTimeout(r, 80));
    await app.close();
  });

  it('reports 503 degraded health when PostgreSQL or Redis dependency check fails', async () => {
    const okRes = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(okRes.body.status).toBe('ok');

    const dbSpy = jest.spyOn(prisma, 'isHealthy').mockResolvedValueOnce(false);
    const dbDownRes = await request(app.getHttpServer()).get('/api/v1/health').expect(503);
    expect(dbDownRes.body.status).toBe('degraded');
    expect(dbDownRes.body.services).toEqual({ database: 'down', redis: 'up' });
    dbSpy.mockRestore();

    const redisSpy = jest.spyOn(redis, 'isHealthy').mockResolvedValueOnce(false);
    const redisDownRes = await request(app.getHttpServer()).get('/api/v1/health').expect(503);
    expect(redisDownRes.body.status).toBe('degraded');
    expect(redisDownRes.body.services).toEqual({ database: 'up', redis: 'down' });
    redisSpy.mockRestore();
  });

  it('flushes queued micro-batched updates cleanly on module shutdown and rejects invalid frames without poisoning room', async () => {
    const { token, userId, documentId } = await seedUserWorkspaceDoc();

    const sock = io(`${baseUrl}/collaboration`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    await waitForEvent(sock, 'connect');
    const joinP = waitForEvent(sock, 'document:sync-response');
    sock.emit('document:join', { documentId });
    await joinP;

    // 1. Oversized and malformed frames return clear errors and keep room healthy.
    const bigErrP = waitForEvent<{ code: string }>(sock, 'document:error');
    sock.emit('document:update', {
      documentId,
      update: Buffer.alloc(MAX_UPDATE_BYTES + 8, 1),
      clientUpdateId: 'too-big',
    });
    expect((await bigErrP).code).toBe('PAYLOAD_TOO_LARGE');

    const badErrP = waitForEvent<{ code: string }>(sock, 'document:error');
    sock.emit('document:update', {
      documentId,
      update: Buffer.from([255, 255, 255]),
      clientUpdateId: 'malformed',
    });
    expect((await badErrP).code).toBe('MALFORMED_UPDATE');

    // 2. Queue a batch with a long timer (500ms) and trigger graceful shutdown flush immediately.
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 500, maxBatchSize: 64 });
    const d1 = new Y.Doc();
    d1.getText('content').insert(0, 'ShutdownFlushedLine ');
    const d2 = new Y.Doc();
    d2.getText('content').insert(0, 'SecondBatchLine');

    const p1 = roomManager.applyAndPersistUpdate(documentId, userId, Y.encodeStateAsUpdate(d1), 1);
    const p2 = roomManager.applyAndPersistUpdate(documentId, userId, Y.encodeStateAsUpdate(d2), 1);

    await roomManager.onModuleDestroy();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.updateId).toBeTruthy();
    expect(r2.updateId).toBeTruthy();

    // Verify cold reload from PostgreSQL contains both flushed edits.
    const reloaded = await persistence.loadDocumentState(documentId);
    const reloadedText = extractPlainTextFromYDoc(reloaded.doc);
    expect(reloadedText).toContain('ShutdownFlushedLine');
    expect(reloadedText).toContain('SecondBatchLine');

    reloaded.doc.destroy();
    d1.destroy();
    d2.destroy();
    sock.close();
  });

  it('maintains unique monotonic column ordering across high-frequency concurrent Kanban task moves', async () => {
    const { token, workspaceId } = await seedUserWorkspaceDoc();

    const boardRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/boards`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'HighFreq Board' })
      .expect(201);

    const colFrom = boardRes.body.columns[0].id as string;
    const colTo = boardRes.body.columns[1].id as string;

    const taskIds: string[] = [];
    for (let i = 0; i < 10; i++) {
      const t = await request(app.getHttpServer())
        .post(`/api/v1/boards/${boardRes.body.id}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({ columnId: colFrom, title: `BurstTask ${i}` })
        .expect(201);
      taskIds.push(t.body.id);
    }

    const moves = await Promise.all(
      taskIds.map((id) =>
        request(app.getHttpServer())
          .post(`/api/v1/tasks/${id}/move`)
          .set('Authorization', `Bearer ${token}`)
          .send({ targetColumnId: colTo, targetIndex: 0 }),
      ),
    );
    expect(moves.every((m) => m.status === 200)).toBe(true);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/boards/${boardRes.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const destTasks = detail.body.tasks.filter((t: { columnId: string }) => t.columnId === colTo);
    expect(destTasks).toHaveLength(10);
    const positions = destTasks.map((t: { position: number }) => t.position);
    expect(new Set(positions).size).toBe(10);
  });
});
