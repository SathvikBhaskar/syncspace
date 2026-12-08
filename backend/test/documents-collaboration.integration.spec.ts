import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { App } from 'supertest/types';
import * as Y from 'yjs';
import { DocumentPersistenceService, extractPlainTextFromYDoc } from '../src/collaboration/document-persistence.service';
import { DocumentRoomManager, MAX_UPDATE_BYTES } from '../src/collaboration/document-room.manager';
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
  });
}

describe('Documents & Real-Time Collaboration Integration (real PostgreSQL + Redis + Socket.IO)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let roomManager: DocumentRoomManager;
  let persistence: DocumentPersistenceService;
  let baseUrl: string;

  let owner: UserSession;
  let editor: UserSession;
  let viewer: UserSession;
  let outsider: UserSession;
  let workspaceId: string;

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

  async function inviteAndAccept(target: UserSession, role: 'EDITOR' | 'VIEWER') {
    const inv = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: target.email, role })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);
  }

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    roomManager = app.get(DocumentRoomManager);
    persistence = app.get(DocumentPersistenceService);

    await app.listen(0);
    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 3001;
    baseUrl = `http://127.0.0.1:${port}`;

    await truncateTestDatabase(prisma);

    owner = await register('Alice Owner', 'collab-owner@example.com');
    editor = await register('Bob Editor', 'collab-editor@example.com');
    viewer = await register('Carol Viewer', 'collab-viewer@example.com');
    outsider = await register('Dave Outsider', 'collab-outsider@example.com');

    const wsRes = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Collab Space' })
      .expect(201);
    workspaceId = wsRes.body.id;

    await inviteAndAccept(editor, 'EDITOR');
    await inviteAndAccept(viewer, 'VIEWER');
  });

  afterAll(async () => {
    await roomManager.onModuleDestroy();
    await truncateTestDatabase(prisma);
    await app.close();
  });

  it('enforces document CRUD, nested hierarchy, cycle prevention, archive/restore, and isolation', async () => {
    const rootRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/documents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'Root Spec' })
      .expect(201);
    const rootId = rootRes.body.id as string;

    const childRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/documents`)
      .set('Authorization', `Bearer ${editor.accessToken}`)
      .send({ title: 'Child Section', parentId: rootId })
      .expect(201);
    const childId = childRes.body.id as string;

    // Cycle prevention: moving root under its own child fails (400).
    await request(app.getHttpServer())
      .post(`/api/v1/documents/${rootId}/move`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ parentId: childId })
      .expect(400);

    // Tree endpoint reflects nesting.
    const treeRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/documents/tree`)
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .expect(200);
    expect(treeRes.body).toHaveLength(1);
    expect(treeRes.body[0].children[0].id).toBe(childId);

    // Cross-workspace outsider & VIEWER write rejections.
    await request(app.getHttpServer())
      .get(`/api/v1/documents/${rootId}`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/documents/${rootId}`)
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .send({ title: 'Viewer Cannot Rename' })
      .expect(403);

    // EDITOR cannot delete (403); OWNER can archive/restore and delete child.
    await request(app.getHttpServer())
      .delete(`/api/v1/documents/${childId}`)
      .set('Authorization', `Bearer ${editor.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/documents/${childId}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/documents/${childId}/restore`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/documents/${childId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
  });

  it('rejects unauthenticated, invalid-JWT, and unauthorized WebSocket connections and room joins', async () => {
    const docRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/documents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'WS Auth Doc' })
      .expect(201);
    const docId = docRes.body.id as string;

    // 1. No token -> handshake rejected with AUTH_REQUIRED.
    const unauthSocket = connectSocket(baseUrl, '');
    const unauthErr = await waitForEvent<Error>(unauthSocket, 'connect_error');
    expect(unauthErr.message).toBe('AUTH_REQUIRED');
    unauthSocket.close();

    // 2. Invalid JWT -> handshake rejected with AUTH_REQUIRED.
    const badJwtSocket = connectSocket(baseUrl, 'invalid.jwt.token');
    const badErr = await waitForEvent<Error>(badJwtSocket, 'connect_error');
    expect(badErr.message).toBe('AUTH_REQUIRED');
    badJwtSocket.close();

    // 3. Outsider valid JWT -> cannot join workspace document room.
    const outsiderSocket = connectSocket(baseUrl, outsider.accessToken);
    await waitForEvent(outsiderSocket, 'connect');
    outsiderSocket.emit('document:join', { documentId: docId });
    const joinErr = await waitForEvent<{ code: string }>(outsiderSocket, 'document:error');
    expect(joinErr.code).toBe('FORBIDDEN');
    outsiderSocket.close();
  });

  it('synchronizes concurrent edits, tolerates duplicates, enforces VIEWER/oversized/malformed rules, survives restart & compaction', async () => {
    const docRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/documents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'Live Sync Doc' })
      .expect(201);
    const docId = docRes.body.id as string;

    const sockOwner = connectSocket(baseUrl, owner.accessToken);
    const sockEditor = connectSocket(baseUrl, editor.accessToken);
    const sockViewer = connectSocket(baseUrl, viewer.accessToken);

    await Promise.all([
      waitForEvent(sockOwner, 'connect'),
      waitForEvent(sockEditor, 'connect'),
      waitForEvent(sockViewer, 'connect'),
    ]);

    const docOwner = new Y.Doc();
    const docEditor = new Y.Doc();
    const docViewer = new Y.Doc();

    const syncP1 = waitForEvent<{ update: Buffer; generation: number }>(sockOwner, 'document:sync-response');
    const syncP2 = waitForEvent<{ update: Buffer; generation: number }>(sockEditor, 'document:sync-response');
    const syncP3 = waitForEvent<{ update: Buffer; generation: number }>(sockViewer, 'document:sync-response');

    sockOwner.emit('document:join', { documentId: docId });
    sockEditor.emit('document:join', { documentId: docId });
    sockViewer.emit('document:join', { documentId: docId });

    const [s1, s2, s3] = await Promise.all([syncP1, syncP2, syncP3]);
    Y.applyUpdate(docOwner, new Uint8Array(s1.update));
    Y.applyUpdate(docEditor, new Uint8Array(s2.update));
    Y.applyUpdate(docViewer, new Uint8Array(s3.update));

    // Presence identity spoofing check: server must bind authenticated name, not forged client metadata.
    const presencePromise = waitForEvent<{ name: string; userId: string }>(sockOwner, 'presence:update');
    sockEditor.emit('presence:update', {
      documentId: docId,
      name: 'FORGED_ADMIN_NAME',
      cursor: { from: 0, to: 0 },
    });
    const presenceEvent = await presencePromise;
    expect(presenceEvent.userId).toBe(editor.userId);
    expect(presenceEvent.name).toBe(editor.name);

    // Wire remote update receivers.
    sockOwner.on('document:update', (p: { update: Buffer }) => Y.applyUpdate(docOwner, new Uint8Array(p.update)));
    sockEditor.on('document:update', (p: { update: Buffer }) => Y.applyUpdate(docEditor, new Uint8Array(p.update)));
    sockViewer.on('document:update', (p: { update: Buffer }) => Y.applyUpdate(docViewer, new Uint8Array(p.update)));

    // Concurrent edits from Owner & Editor simultaneously.
    docOwner.getText('content').insert(0, 'Alpha ');
    const ownerUpdate = Y.encodeStateAsUpdate(docOwner);

    docEditor.getText('content').insert(0, 'Beta ');
    const editorUpdate = Y.encodeStateAsUpdate(docEditor);

    const ack1 = waitForEvent<{ persisted: boolean; duplicate: boolean }>(sockOwner, 'document:update-ack');
    const ack2 = waitForEvent<{ persisted: boolean; duplicate: boolean }>(sockEditor, 'document:update-ack');

    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.from(ownerUpdate),
      clientUpdateId: 'c1',
      generation: 1,
    });
    sockEditor.emit('document:update', {
      documentId: docId,
      update: Buffer.from(editorUpdate),
      clientUpdateId: 'c2',
      generation: 1,
    });

    const [a1, a2] = await Promise.all([ack1, ack2]);
    expect(a1.persisted).toBe(true);
    expect(a2.persisted).toBe(true);

    // Wait briefly for broadcast convergence.
    await new Promise((r) => setTimeout(r, 150));

    expect(docOwner.getText('content').toJSON()).toBe(docEditor.getText('content').toJSON());
    expect(docViewer.getText('content').toJSON()).toBe(docOwner.getText('content').toJSON());
    expect(docOwner.getText('content').toJSON()).toContain('Alpha');
    expect(docOwner.getText('content').toJSON()).toContain('Beta');

    // Duplicate update tolerance.
    const dupAckP = waitForEvent<{ duplicate: boolean; persisted: boolean }>(sockOwner, 'document:update-ack');
    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.from(ownerUpdate),
      clientUpdateId: 'c1-dup',
      generation: 1,
    });
    const dupAck = await dupAckP;
    expect(dupAck.duplicate).toBe(true);

    // VIEWER cannot push updates via WebSocket (FORBIDDEN).
    const viewerDocCopy = new Y.Doc();
    viewerDocCopy.getText('content').insert(0, 'Unauthorized');
    const viewerErrP = waitForEvent<{ code: string }>(sockViewer, 'document:error');
    sockViewer.emit('document:update', {
      documentId: docId,
      update: Buffer.from(Y.encodeStateAsUpdate(viewerDocCopy)),
      clientUpdateId: 'v1',
    });
    const viewerErr = await viewerErrP;
    expect(viewerErr.code).toBe('FORBIDDEN');

    // Oversized & malformed payloads rejected safely.
    const oversizedErrP = waitForEvent<{ code: string }>(sockOwner, 'document:error');
    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.alloc(MAX_UPDATE_BYTES + 10, 1),
      clientUpdateId: 'oversize',
    });
    expect((await oversizedErrP).code).toBe('PAYLOAD_TOO_LARGE');

    const malformedErrP = waitForEvent<{ code: string }>(sockOwner, 'document:error');
    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.from([255, 255, 255, 255]),
      clientUpdateId: 'malformed',
    });
    expect((await malformedErrP).code).toBe('MALFORMED_UPDATE');

    // DB failure check: persistence failure returns PERSISTENCE_FAILED and NO ack.
    const failSpy = jest
      .spyOn(persistence, 'appendUpdate')
      .mockRejectedValueOnce(new Error('Simulated PG failure'));
    const tempDoc = new Y.Doc();
    tempDoc.getText('content').insert(0, 'Unpersisted');
    const failErrP = waitForEvent<{ code: string; clientUpdateId: string }>(sockOwner, 'document:error');
    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.from(Y.encodeStateAsUpdate(tempDoc)),
      clientUpdateId: 'fail-1',
      generation: 1,
    });
    const failErr = await failErrP;
    expect(failErr.code).toBe('PERSISTENCE_FAILED');
    expect(failErr.clientUpdateId).toBe('fail-1');
    failSpy.mockRestore();

    // Compaction preserves document content cleanly.
    const compacted = await persistence.compactUpdates(docId);
    expect(compacted.compactedRows).toBeGreaterThanOrEqual(2);

    // Simulated backend restart: evict active room from memory and verify fresh client gets persisted state.
    const expectedText = docOwner.getText('content').toJSON();
    sockOwner.close();
    sockEditor.close();
    sockViewer.close();
    await roomManager.evictRoom(docId);

    const sockRejoined = connectSocket(baseUrl, owner.accessToken);
    await waitForEvent(sockRejoined, 'connect');
    const rejoinSyncP = waitForEvent<{ update: Buffer }>(sockRejoined, 'document:sync-response');
    sockRejoined.emit('document:join', { documentId: docId });
    const rejoinSync = await rejoinSyncP;
    const restoredDoc = new Y.Doc();
    Y.applyUpdate(restoredDoc, new Uint8Array(rejoinSync.update));
    expect(restoredDoc.getText('content').toJSON()).toBe(expectedText);
    expect(extractPlainTextFromYDoc(restoredDoc)).toBe(expectedText.trim());
    sockRejoined.close();
  });

  it('enforces live role downgrade, member removal, and generation-safe version restoration', async () => {
    const docRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/documents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'Version & Authz Doc' })
      .expect(201);
    const docId = docRes.body.id as string;

    const sockOwner = connectSocket(baseUrl, owner.accessToken);
    const sockEditor = connectSocket(baseUrl, editor.accessToken);
    await Promise.all([waitForEvent(sockOwner, 'connect'), waitForEvent(sockEditor, 'connect')]);

    const s1P = waitForEvent(sockOwner, 'document:sync-response');
    const s2P = waitForEvent(sockEditor, 'document:sync-response');
    sockOwner.emit('document:join', { documentId: docId });
    sockEditor.emit('document:join', { documentId: docId });
    await Promise.all([s1P, s2P]);

    // Write v1 content and save named version.
    const yDoc = new Y.Doc();
    yDoc.getText('content').insert(0, 'Version 1 baseline');
    const ackV1 = waitForEvent(sockOwner, 'document:update-ack');
    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.from(Y.encodeStateAsUpdate(yDoc)),
      clientUpdateId: 'v1-init',
      generation: 1,
    });
    await ackV1;

    const verRes = await request(app.getHttpServer())
      .post(`/api/v1/documents/${docId}/versions`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ label: 'v1 baseline' })
      .expect(201);

    // Edit further after v1.
    yDoc.getText('content').insert(18, ' + extra edits');
    const ackV2 = waitForEvent(sockOwner, 'document:update-ack');
    sockOwner.emit('document:update', {
      documentId: docId,
      update: Buffer.from(Y.encodeStateAsUpdate(yDoc)),
      clientUpdateId: 'v2-edit',
      generation: 1,
    });
    await ackV2;

    // Restore v1 -> increments generation to 2 and broadcasts document:restored.
    const restoredBroadcastP = waitForEvent<{
      generation: number;
      restoredFromVersionNumber: number;
      stateUpdate: Buffer;
    }>(sockEditor, 'document:restored');

    const restoreRes = await request(app.getHttpServer())
      .post(`/api/v1/documents/${docId}/versions/${verRes.body.id}/restore`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    expect(restoreRes.body.generation).toBe(2);
    const restoredEvent = await restoredBroadcastP;
    expect(restoredEvent.generation).toBe(2);

    const checkRestoredDoc = new Y.Doc();
    Y.applyUpdate(checkRestoredDoc, new Uint8Array(restoredEvent.stateUpdate));
    expect(extractPlainTextFromYDoc(checkRestoredDoc)).toBe('Version 1 baseline');

    // Stale client sending generation=1 update is rejected with STALE_GENERATION.
    const staleErrP = waitForEvent<{ code: string; currentGeneration: number }>(
      sockEditor,
      'document:error',
    );
    yDoc.getText('content').insert(0, 'Stale ');
    sockEditor.emit('document:update', {
      documentId: docId,
      update: Buffer.from(Y.encodeStateAsUpdate(yDoc)),
      clientUpdateId: 'stale-gen',
      generation: 1,
    });
    const staleErr = await staleErrP;
    expect(staleErr.code).toBe('STALE_GENERATION');
    expect(staleErr.currentGeneration).toBe(2);

    // Live role downgrade: Owner downgrades Editor -> VIEWER via REST.
    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const editorMember = membersRes.body.find((m: { userId: string }) => m.userId === editor.userId);

    const roleUpdatedP = waitForEvent<{ role: string }>(sockEditor, 'document:role-updated');
    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/members/${editorMember.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ role: 'VIEWER' })
      .expect(200);
    expect((await roleUpdatedP).role).toBe('VIEWER');

    // Downgraded user cannot push gen=2 edit anymore.
    const downgradedErrP = waitForEvent<{ code: string }>(sockEditor, 'document:error');
    const newEdit = new Y.Doc();
    newEdit.getText('content').insert(0, 'Blocked after downgrade');
    sockEditor.emit('document:update', {
      documentId: docId,
      update: Buffer.from(Y.encodeStateAsUpdate(newEdit)),
      clientUpdateId: 'post-downgrade',
      generation: 2,
    });
    expect((await downgradedErrP).code).toBe('FORBIDDEN');

    // Live member removal revokes socket access immediately.
    const revokedP = waitForEvent<{ documentId: string }>(sockEditor, 'document:access-revoked');
    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${workspaceId}/members/${editorMember.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect((await revokedP).documentId).toBe(docId);

    sockOwner.close();
    sockEditor.close();
  });
});
