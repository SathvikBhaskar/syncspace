import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { App } from 'supertest/types';
import * as Y from 'yjs';
import { AuthService } from '../src/auth/auth.service';
import { DocumentPersistenceService, extractPlainTextFromYDoc } from '../src/collaboration/document-persistence.service';
import { DocumentRoomManager } from '../src/collaboration/document-room.manager';
import { PrismaService } from '../src/prisma/prisma.service';
import { createLiveTestApp, truncateTestDatabase } from './test-db.helper';

interface UserSession {
  userId: string;
  email: string;
  name: string;
  accessToken: string;
}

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

function connectSocket(baseUrl: string, token: string): Socket {
  return io(`${baseUrl}/collaboration`, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
}

function encodeTextInsert(content: string, baseDoc?: Y.Doc): Uint8Array {
  const doc = baseDoc ?? new Y.Doc();
  doc.getText('content').insert(0, content);
  const bytes = Y.encodeStateAsUpdate(doc);
  if (!baseDoc) doc.destroy();
  return bytes;
}

describe('Phase 4 Collaboration Concurrency, Authz & Restoration Races (live Postgres + Redis + Socket.IO)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let roomManager: DocumentRoomManager;
  let persistence: DocumentPersistenceService;
  let authService: AuthService;
  let jwtService: JwtService;
  let baseUrl: string;

  async function register(name: string, email: string): Promise<UserSession> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name, email, password: 'StrongPassword1!' })
      .expect(201);
    return {
      userId: res.body.user.id,
      email: res.body.user.email,
      name: res.body.user.name,
      accessToken: res.body.accessToken,
    };
  }

  async function createWorkspaceAndDoc(title = 'Race Doc') {
    const uniq = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const owner = await register('Owner', `p4owner-${uniq}@example.com`);
    const editor = await register('Editor', `p4editor-${uniq}@example.com`);

    const ws = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: `P4 WS ${uniq}` })
      .expect(201);

    const inv = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${ws.body.id}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: editor.email, role: 'EDITOR' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${editor.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const doc = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${ws.body.id}/documents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title })
      .expect(201);

    return { owner, editor, workspaceId: ws.body.id as string, documentId: doc.body.id as string };
  }

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    roomManager = app.get(DocumentRoomManager);
    persistence = app.get(DocumentPersistenceService);
    authService = app.get(AuthService);
    jwtService = app.get(JwtService);
    const address = app.getHttpServer().listen().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  beforeEach(async () => {
    await truncateTestDatabase(prisma);
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 5, maxBatchSize: 64 });
  });

  afterAll(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.close();
  });

  it('rejects queued batch updates when user role is downgraded to VIEWER or membership removed in DB during batch window', async () => {
    const { editor, workspaceId, documentId } = await createWorkspaceAndDoc();
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 80, maxBatchSize: 32 });

    const sock = connectSocket(baseUrl, editor.accessToken);
    await waitForEvent(sock, 'connect');
    const syncPromise = waitForEvent(sock, 'document:sync-response');
    sock.emit('document:join', { documentId });
    await syncPromise;

    const errPromise = waitForEvent<{ code: string }>(sock, 'document:error');
    sock.emit('document:update', {
      documentId,
      update: encodeTextInsert('SneakyDowngradedEdit'),
      clientUpdateId: 'downgrade-1',
      generation: 1,
    });

    // Directly downgrade in PostgreSQL while update sits in batch window (without relying only on event push).
    await prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId, userId: editor.userId } },
      data: { role: 'VIEWER' },
    });

    const err = await errPromise;
    expect(err.code).toBe('FORBIDDEN');

    const loaded = await persistence.loadDocumentState(documentId);
    expect(extractPlainTextFromYDoc(loaded.doc)).toBe('');
    loaded.doc.destroy();
    sock.close();
  });

  it('revokes queued updates if workspace membership is removed while update waits in batch window', async () => {
    const { editor, workspaceId, documentId } = await createWorkspaceAndDoc();
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 80, maxBatchSize: 32 });

    const sock = connectSocket(baseUrl, editor.accessToken);
    await waitForEvent(sock, 'connect');
    const syncP = waitForEvent(sock, 'document:sync-response');
    sock.emit('document:join', { documentId });
    await syncP;

    const revokedP = waitForEvent<{ documentId: string }>(sock, 'document:access-revoked');
    sock.emit('document:update', {
      documentId,
      update: encodeTextInsert('RemovedMemberEdit'),
      clientUpdateId: 'remove-1',
      generation: 1,
    });

    await prisma.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId, userId: editor.userId } },
    });

    const revoked = await revokedP;
    expect(revoked.documentId).toBe(documentId);

    const loaded = await persistence.loadDocumentState(documentId);
    expect(extractPlainTextFromYDoc(loaded.doc)).toBe('');
    loaded.doc.destroy();
    sock.close();
  });

  it('rejects queued batch update when JWT expires during batch wait and disconnects when sessions are revoked via logoutAll', async () => {
    const { owner, editor, documentId } = await createWorkspaceAndDoc();

    // 1. Short-lived 1-second JWT expiring mid-batch.
    const shortToken = await jwtService.signAsync(
      { sub: owner.userId, email: owner.email, type: 'access', tv: 0 },
      { expiresIn: '1s' },
    );
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 1200, maxBatchSize: 32 });

    const shortSock = connectSocket(baseUrl, shortToken);
    await waitForEvent(shortSock, 'connect');
    const s1 = waitForEvent(shortSock, 'document:sync-response');
    shortSock.emit('document:join', { documentId });
    await s1;

    const expiredErrP = waitForEvent<{ code: string }>(shortSock, 'document:error');
    shortSock.emit('document:update', {
      documentId,
      update: encodeTextInsert('ExpiredJwtEdit'),
      clientUpdateId: 'exp-1',
      generation: 1,
    });

    const expErr = await expiredErrP;
    expect(expErr.code).toBe('AUTH_EXPIRED');

    // 2. Active socket disconnected immediately on logoutAll session revocation.
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 10, maxBatchSize: 32 });
    const edSock = connectSocket(baseUrl, editor.accessToken);
    await waitForEvent(edSock, 'connect');
    const s2 = waitForEvent(edSock, 'document:sync-response');
    edSock.emit('document:join', { documentId });
    await s2;

    const logoutErrP = waitForEvent<{ code: string }>(edSock, 'document:error');
    await authService.logoutAll(editor.userId);
    const logoutErr = await logoutErrP;
    expect(logoutErr.code).toBe('AUTH_EXPIRED');

    // 3. Reconnecting with the previously revoked access token must be rejected during WS handshake.
    const revokedReconnectSock = connectSocket(baseUrl, editor.accessToken);
    const reconnectErr = await new Promise<Error>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Expected revoked reconnect rejection')), 3000);
      revokedReconnectSock.once('connect', () => {
        clearTimeout(t);
        reject(new Error('Revoked token should not reconnect'));
      });
      revokedReconnectSock.once('connect_error', (err) => {
        clearTimeout(t);
        resolve(err);
      });
    });
    expect(reconnectErr.message).toBe('AUTH_REQUIRED');
    revokedReconnectSock.close();

    // 4. Changing password revokes unexpired access tokens on subsequent WS reconnection as well.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/password')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ currentPassword: 'StrongPassword1!', newPassword: 'UpdatedPassword123!' })
      .expect(200);

    const pwRevokedSock = connectSocket(baseUrl, owner.accessToken);
    const pwReconnectErr = await new Promise<Error>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Expected password-revoked reconnect rejection')), 3000);
      pwRevokedSock.once('connect', () => {
        clearTimeout(t);
        reject(new Error('Password-revoked token should not reconnect'));
      });
      pwRevokedSock.once('connect_error', (err) => {
        clearTimeout(t);
        resolve(err);
      });
    });
    expect(pwReconnectErr.message).toBe('AUTH_REQUIRED');
    pwRevokedSock.close();

    const loaded = await persistence.loadDocumentState(documentId);
    expect(extractPlainTextFromYDoc(loaded.doc)).toBe('');
    loaded.doc.destroy();
    shortSock.close();
    edSock.close();
  });

  it('rejects queued updates when document is archived or deleted during batch window', async () => {
    const { owner, documentId } = await createWorkspaceAndDoc();
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 80, maxBatchSize: 32 });

    const sock = connectSocket(baseUrl, owner.accessToken);
    await waitForEvent(sock, 'connect');
    const s1 = waitForEvent(sock, 'document:sync-response');
    sock.emit('document:join', { documentId });
    await s1;

    const failPromise = waitForEvent<{ code: string }>(sock, 'document:error');
    sock.emit('document:update', {
      documentId,
      update: encodeTextInsert('EditWhileArchiving'),
      clientUpdateId: 'arch-1',
      generation: 1,
    });

    await request(app.getHttpServer())
      .post(`/api/v1/documents/${documentId}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const err = await failPromise;
    expect(err.code).toBe('PERSISTENCE_FAILED');

    // Verify deletion clears queued edits as ACCESS_REVOKED cleanly too.
    const doc2 = await createWorkspaceAndDoc('DeleteRace');
    const sock2 = connectSocket(baseUrl, doc2.owner.accessToken);
    await waitForEvent(sock2, 'connect');
    const s2 = waitForEvent(sock2, 'document:sync-response');
    sock2.emit('document:join', { documentId: doc2.documentId });
    await s2;

    const revokedP = waitForEvent<{ documentId: string }>(sock2, 'document:access-revoked');
    sock2.emit('document:update', {
      documentId: doc2.documentId,
      update: encodeTextInsert('EditWhileDeleting'),
      clientUpdateId: 'del-1',
      generation: 1,
    });

    await request(app.getHttpServer())
      .delete(`/api/v1/documents/${doc2.documentId}`)
      .set('Authorization', `Bearer ${doc2.owner.accessToken}`)
      .expect(200);

    const rev = await revokedP;
    expect(rev.documentId).toBe(doc2.documentId);

    sock.close();
    sock2.close();
  });

  it('blocks stale-generation batch updates when version restoration runs concurrently and serializes restoration with compaction', async () => {
    const { owner, documentId } = await createWorkspaceAndDoc();

    const v1Doc = new Y.Doc();
    v1Doc.getText('content').insert(0, 'Baseline V1');
    await roomManager.applyAndPersistUpdate(documentId, owner.userId, Y.encodeStateAsUpdate(v1Doc), 1);
    const v1 = await persistence.createVersion(
      documentId,
      owner.userId,
      'V1',
      Y.encodeStateAsUpdate(v1Doc),
      'Baseline V1',
    );

    // Trigger >= 50 uncompacted rows to exercise background compaction alongside restoreVersion.
    for (let i = 0; i < 52; i++) {
      v1Doc.getText('content').insert(0, `u${i} `);
      const inc = Y.encodeStateAsUpdate(v1Doc);
      await persistence.appendUpdate(documentId, owner.userId, inc, extractPlainTextFromYDoc(v1Doc));
    }

    // Start compaction + concurrent restoreVersion.
    const compactP = persistence.compactUpdates(documentId);
    const restoreP = roomManager.restoreVersion(documentId, v1.id, owner.userId);
    await Promise.all([compactP, restoreP]);

    const postRestore = await persistence.loadDocumentState(documentId);
    expect(postRestore.generation).toBe(2);
    expect(extractPlainTextFromYDoc(postRestore.doc)).toBe('Baseline V1');
    postRestore.doc.destroy();

    // Now test queued gen-1 batch update rejected when restore runs while batch is waiting.
    const doc2 = await createWorkspaceAndDoc('BatchRestoreRace');
    const dInit = new Y.Doc();
    dInit.getText('content').insert(0, 'Clean V1');
    await roomManager.applyAndPersistUpdate(doc2.documentId, doc2.owner.userId, Y.encodeStateAsUpdate(dInit), 1);
    const snap = await persistence.createVersion(
      doc2.documentId,
      doc2.owner.userId,
      'V1',
      Y.encodeStateAsUpdate(dInit),
      'Clean V1',
    );

    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 80, maxBatchSize: 32 });
    const sock = connectSocket(baseUrl, doc2.owner.accessToken);
    await waitForEvent(sock, 'connect');
    const joinP = waitForEvent(sock, 'document:sync-response');
    sock.emit('document:join', { documentId: doc2.documentId });
    await joinP;

    dInit.getText('content').insert(0, 'DirtyGen1 ');
    const staleErrP = waitForEvent<{ code: string; currentGeneration?: number }>(sock, 'document:error');
    sock.emit('document:update', {
      documentId: doc2.documentId,
      update: Y.encodeStateAsUpdate(dInit),
      clientUpdateId: 'stale-batch-1',
      generation: 1,
    });

    await request(app.getHttpServer())
      .post(`/api/v1/documents/${doc2.documentId}/versions/${snap.id}/restore`)
      .set('Authorization', `Bearer ${doc2.owner.accessToken}`)
      .expect(200);

    const staleErr = await staleErrP;
    expect(staleErr.code).toBe('STALE_GENERATION');
    expect(staleErr.currentGeneration).toBe(2);

    const loaded2 = await persistence.loadDocumentState(doc2.documentId);
    expect(extractPlainTextFromYDoc(loaded2.doc)).toBe('Clean V1');
    loaded2.doc.destroy();
    dInit.destroy();
    v1Doc.destroy();
    sock.close();
  });

  it('handles DB failure during group commit safely, deduplicates replays after eviction, and reconciles reconnect during partial batch', async () => {
    const { owner, editor, documentId } = await createWorkspaceAndDoc();
    roomManager.configureBatching({ mode: 'batched', batchWindowMs: 25, maxBatchSize: 32 });

    const sOwner = connectSocket(baseUrl, owner.accessToken);
    const sEditor = connectSocket(baseUrl, editor.accessToken);
    await Promise.all([waitForEvent(sOwner, 'connect'), waitForEvent(sEditor, 'connect')]);
    const j1 = waitForEvent(sOwner, 'document:sync-response');
    const j2 = waitForEvent(sEditor, 'document:sync-response');
    sOwner.emit('document:join', { documentId });
    sEditor.emit('document:join', { documentId });
    await Promise.all([j1, j2]);

    // 1. Group commit failure leaves room clean and allows recovery on subsequent update.
    const spy = jest
      .spyOn(persistence, 'appendUpdatesBatch')
      .mockRejectedValueOnce(new Error('Simulated PG batch write outage'));

    const dA = new Y.Doc();
    dA.getText('content').insert(0, 'FailGroupA ');
    const dB = new Y.Doc();
    dB.getText('content').insert(0, 'FailGroupB ');

    const err1 = waitForEvent<{ code: string }>(sOwner, 'document:error');
    const err2 = waitForEvent<{ code: string }>(sEditor, 'document:error');
    sOwner.emit('document:update', {
      documentId,
      update: Y.encodeStateAsUpdate(dA),
      clientUpdateId: 'fail-a',
      generation: 1,
    });
    sEditor.emit('document:update', {
      documentId,
      update: Y.encodeStateAsUpdate(dB),
      clientUpdateId: 'fail-b',
      generation: 1,
    });

    expect((await err1).code).toBe('PERSISTENCE_FAILED');
    expect((await err2).code).toBe('PERSISTENCE_FAILED');
    spy.mockRestore();

    // 2. Partial batch + disconnect/reconnect recovery + duplicate replay after room eviction.
    const dOk = new Y.Doc();
    dOk.getText('content').insert(0, 'RecoveredText');
    const okUpdate = Y.encodeStateAsUpdate(dOk);

    const ackOk = waitForEvent<{ persisted: boolean; duplicate: boolean }>(sOwner, 'document:update-ack');
    sOwner.emit('document:update', {
      documentId,
      update: okUpdate,
      clientUpdateId: 'ok-1',
      generation: 1,
    });
    // Editor disconnects mid-flight, then reconnects using state-vector sync.
    sEditor.close();
    const ackRes = await ackOk;
    expect(ackRes.persisted).toBe(true);
    expect(ackRes.duplicate).toBe(false);

    // Simulate server restart via room eviction and reload.
    await roomManager.evictRoom(documentId);

    const sRejoined = connectSocket(baseUrl, editor.accessToken);
    await waitForEvent(sRejoined, 'connect');
    const rejoinedSyncP = waitForEvent<{ update: Uint8Array }>(sRejoined, 'document:sync-response');
    sRejoined.emit('document:join', { documentId });
    const syncData = await rejoinedSyncP;
    const rejoinedDoc = new Y.Doc();
    Y.applyUpdate(rejoinedDoc, new Uint8Array(syncData.update));
    expect(rejoinedDoc.getText('content').toJSON()).toBe('RecoveredText');

    // Duplicate replay after restart returns duplicate: true and inserts 0 new DB rows.
    const countBefore = await prisma.documentUpdate.count({ where: { documentId } });
    const dupAckP = waitForEvent<{ duplicate: boolean; persisted: boolean }>(sRejoined, 'document:update-ack');
    sRejoined.emit('document:update', {
      documentId,
      update: okUpdate,
      clientUpdateId: 'dup-replay',
      generation: 1,
    });
    const dupAck = await dupAckP;
    expect(dupAck.duplicate).toBe(true);
    expect(dupAck.persisted).toBe(true);
    const countAfter = await prisma.documentUpdate.count({ where: { documentId } });
    expect(countAfter).toBe(countBefore);

    rejoinedDoc.destroy();
    dA.destroy();
    dB.destroy();
    dOk.destroy();
    sOwner.close();
    sRejoined.close();
  });
});
