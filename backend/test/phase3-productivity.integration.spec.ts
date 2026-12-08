import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { App } from 'supertest/types';
import * as Y from 'yjs';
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

describe('Phase 3 Productivity Features Live Integration (PostgreSQL + Redis + Socket.IO)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let baseUrl: string;

  let owner: UserSession;
  let editorA: UserSession;
  let editorB: UserSession;
  let viewer: UserSession;
  let outsider: UserSession;
  let workspaceId: string;
  let otherWorkspaceId: string;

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

  async function inviteAndAccept(
    wsId: string,
    target: UserSession,
    role: 'EDITOR' | 'VIEWER',
  ) {
    const inv = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${wsId}/invitations`)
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

    await app.listen(0);
    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 3001;
    baseUrl = `http://127.0.0.1:${port}`;

    await truncateTestDatabase(prisma);

    owner = await register('Owner P3', 'p3-owner@example.com');
    editorA = await register('Editor A', 'p3-editor-a@example.com');
    editorB = await register('Editor B', 'p3-editor-b@example.com');
    viewer = await register('Viewer P3', 'p3-viewer@example.com');
    outsider = await register('Outsider P3', 'p3-outsider@example.com');

    const wsRes = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Phase3 WS' })
      .expect(201);
    workspaceId = wsRes.body.id;

    await inviteAndAccept(workspaceId, editorA, 'EDITOR');
    await inviteAndAccept(workspaceId, editorB, 'EDITOR');
    await inviteAndAccept(workspaceId, viewer, 'VIEWER');

    const otherWsRes = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ name: 'Isolated Other WS' })
      .expect(201);
    otherWorkspaceId = otherWsRes.body.id;
  });

  afterAll(async () => {
    await truncateTestDatabase(prisma);
    await app.close();
  });

  it('supports board CRUD, column reorder, safe non-empty column deletion, and VIEWER restrictions', async () => {
    const created = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/boards`)
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .send({ name: 'Sprint Board', description: 'Phase 3 delivery' })
      .expect(201);

    const boardId: string = created.body.id;
    expect(created.body.columns).toHaveLength(5);

    const firstColId: string = created.body.columns[0].id;
    const secondColId: string = created.body.columns[1].id;

    // Create task in column 0
    const taskRes = await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/tasks`)
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .send({ columnId: firstColId, title: 'Protect column deletion', priority: 'HIGH' })
      .expect(201);

    // VIEWER cannot mutate board/tasks
    await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/tasks`)
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .send({ columnId: firstColId, title: 'Viewer hijack' })
      .expect(403);

    // Deleting non-empty column without moveToColumnId must refuse with 400
    await request(app.getHttpServer())
      .delete(`/api/v1/boards/${boardId}/columns/${firstColId}`)
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .expect(400);

    // Deleting with moveToColumnId atomically preserves task in destination column
    const delRes = await request(app.getHttpServer())
      .delete(
        `/api/v1/boards/${boardId}/columns/${firstColId}?moveToColumnId=${secondColId}`,
      )
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .expect(200);
    expect(delRes.body.movedTaskCount).toBe(1);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/boards/${boardId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const movedTask = detail.body.tasks.find(
      (t: { id: string }) => t.id === taskRes.body.id,
    );
    expect(movedTask.columnId).toBe(secondColId);

    // Reorder remaining columns
    const remainingIds: string[] = detail.body.columns.map((c: { id: string }) => c.id);
    const reversed = [...remainingIds].reverse();
    await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/columns/reorder`)
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .send({ columnIds: reversed })
      .expect(200);
  });

  it('handles all 6 concurrent task movement and authorization edge cases safely', async () => {
    const board = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/boards`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Concurrency Board' })
      .expect(201);

    const boardId: string = board.body.id;
    const colA: string = board.body.columns[0].id;
    const colB: string = board.body.columns[1].id;
    const colC: string = board.body.columns[2].id;

    const t1 = await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/tasks`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ columnId: colA, title: 'Task One' })
      .expect(201);

    const t2 = await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/tasks`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ columnId: colA, title: 'Task Two' })
      .expect(201);

    // Scenario 1: Two users move the SAME task simultaneously with expectedVersion=1
    const [move1Res, move2Res] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/tasks/${t1.body.id}/move`)
        .set('Authorization', `Bearer ${editorA.accessToken}`)
        .send({ targetColumnId: colB, targetIndex: 0, expectedVersion: 1 }),
      request(app.getHttpServer())
        .post(`/api/v1/tasks/${t1.body.id}/move`)
        .set('Authorization', `Bearer ${editorB.accessToken}`)
        .send({ targetColumnId: colC, targetIndex: 0, expectedVersion: 1 }),
    ]);

    const statuses = [move1Res.status, move2Res.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflictBody = move1Res.status === 409 ? move1Res.body : move2Res.body;
    expect(conflictBody.latestTask.version).toBe(2);

    // Scenario 2: Two users insert TWO distinct tasks into colB at index 0 concurrently
    const [insA, insB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/tasks/${t1.body.id}/move`)
        .set('Authorization', `Bearer ${editorA.accessToken}`)
        .send({ targetColumnId: colB, targetIndex: 0 }),
      request(app.getHttpServer())
        .post(`/api/v1/tasks/${t2.body.id}/move`)
        .set('Authorization', `Bearer ${editorB.accessToken}`)
        .send({ targetColumnId: colB, targetIndex: 0 }),
    ]);
    expect(insA.status).toBe(200);
    expect(insB.status).toBe(200);
    expect(insA.body.position).not.toBe(insB.body.position);

    // Scenario 3: Moving a task into a column being deleted concurrently
    const tempCol = await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/columns`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Ephemeral Col' })
      .expect(201);

    const [delColRes, moveIntoTempRes] = await Promise.all([
      request(app.getHttpServer())
        .delete(`/api/v1/boards/${boardId}/columns/${tempCol.body.id}?moveToColumnId=${colA}`)
        .set('Authorization', `Bearer ${owner.accessToken}`),
      request(app.getHttpServer())
        .post(`/api/v1/tasks/${t2.body.id}/move`)
        .set('Authorization', `Bearer ${editorA.accessToken}`)
        .send({ targetColumnId: tempCol.body.id, targetIndex: 0 }),
    ]);
    // Either delete ran first (move rejected cleanly 400), OR move ran first then delete safely migrated t2 -> colA (no lost tasks)
    expect([200, 400]).toContain(delColRes.status);
    expect([200, 400]).toContain(moveIntoTempRes.status);
    const boardCheck = await request(app.getHttpServer())
      .get(`/api/v1/boards/${boardId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(boardCheck.body.tasks.some((t: { id: string }) => t.id === t2.body.id)).toBe(
      true,
    );

    // Scenario 4: Cross-workspace task move rejected
    const otherBoard = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${otherWorkspaceId}/boards`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ name: 'Outsider Board' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${t1.body.id}/move`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ targetColumnId: otherBoard.body.columns[0].id, targetIndex: 0 })
      .expect(403);

    // Scenario 5: VIEWER attempting to reorder/move tasks rejected
    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${t1.body.id}/move`)
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .send({ targetColumnId: colA, targetIndex: 0 })
      .expect(403);

    // Scenario 6: Downgrade editorA -> VIEWER and verify live task move is blocked immediately
    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const memberA = membersRes.body.find(
      (m: { userId: string }) => m.userId === editorA.userId,
    );

    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/members/${memberA.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ role: 'VIEWER' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${t1.body.id}/move`)
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .send({ targetColumnId: colC, targetIndex: 0 })
      .expect(403);

    // Restore editorA -> EDITOR for subsequent tests
    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/members/${memberA.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ role: 'EDITOR' })
      .expect(200);
  });

  it('synchronizes board updates and notifications over Socket.IO, validates mentions, and revokes removed members', async () => {
    const boardRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/boards`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Realtime Board' })
      .expect(201);
    const boardId: string = boardRes.body.id;
    const col0: string = boardRes.body.columns[0].id;
    const col1: string = boardRes.body.columns[1].id;

    const sockOwner = connectSocket(baseUrl, owner.accessToken);
    const sockEditorB = connectSocket(baseUrl, editorB.accessToken);
    const sockOutsider = connectSocket(baseUrl, outsider.accessToken);

    try {
      await Promise.all([
        waitForEvent(sockOwner, 'connect'),
        waitForEvent(sockEditorB, 'connect'),
        waitForEvent(sockOutsider, 'connect'),
      ]);

      // Outsider board subscription rejected
      const outsiderErr = waitForEvent<{ code: string }>(sockOutsider, 'board:error');
      sockOutsider.emit('board:join', { boardId });
      expect((await outsiderErr).code).toBe('FORBIDDEN');

      // Authorized board subscriptions succeed
      const joinedOwner = waitForEvent<{ boardId: string }>(sockOwner, 'board:joined');
      const joinedB = waitForEvent<{ boardId: string }>(sockEditorB, 'board:joined');
      sockOwner.emit('board:join', { boardId });
      sockEditorB.emit('board:join', { boardId });
      await Promise.all([joinedOwner, joinedB]);

      // Creating and assigning task to editorB sends live board:event + live notification:new
      const liveBoardCreated = waitForEvent<{ type: string; boardId: string }>(
        sockEditorB,
        'board:event',
      );
      const liveAssignNotif = waitForEvent<{ type: string; entityId: string }>(
        sockEditorB,
        'notification:new',
      );

      const createdTask = await request(app.getHttpServer())
        .post(`/api/v1/boards/${boardId}/tasks`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          columnId: col0,
          title: 'Realtime Task Move Target',
          assigneeId: editorB.userId,
        })
        .expect(201);

      expect((await liveBoardCreated).type).toBe('task.created');
      expect((await liveAssignNotif).type).toBe('TASK_ASSIGNED');

      // Task move broadcasts live event
      const liveMoveEvt = waitForEvent<{ type: string; payload: { task: { columnId: string } } }>(
        sockEditorB,
        'board:event',
      );
      await request(app.getHttpServer())
        .post(`/api/v1/tasks/${createdTask.body.id}/move`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ targetColumnId: col1, targetIndex: 0 })
        .expect(200);
      expect((await liveMoveEvt).payload.task.columnId).toBe(col1);

      // Comments + mentions: mentioning outsider is rejected (400)
      await request(app.getHttpServer())
        .post(`/api/v1/tasks/${createdTask.body.id}/comments`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ body: `Hello @[Outsider](${outsider.userId})` })
        .expect(400);

      // Mentioning editorB persists MENTION notification + delivers live + survives disconnect check
      const liveMentionNotif = waitForEvent<{ type: string; entityId: string }>(
        sockEditorB,
        'notification:new',
      );
      const commentRes = await request(app.getHttpServer())
        .post(`/api/v1/tasks/${createdTask.body.id}/comments`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          body: `Please check @[Editor B](${editorB.userId}) @[Editor B](${editorB.userId}) and @[Owner](${owner.userId})`,
        })
        .expect(201);

      // Deduplicated and self-mention omitted
      expect(commentRes.body.mentionedUserIds).toEqual([editorB.userId, owner.userId]);
      expect((await liveMentionNotif).type).toBe('MENTION');

      // Replied comment creates COMMENT_REPLY notification for owner
      const replyNotif = waitForEvent<{ type: string }>(sockOwner, 'notification:new');
      await request(app.getHttpServer())
        .post(`/api/v1/tasks/${createdTask.body.id}/comments`)
        .set('Authorization', `Bearer ${editorB.accessToken}`)
        .send({ body: 'On it!', parentId: commentRes.body.id })
        .expect(201);
      expect((await replyNotif).type).toBe('COMMENT_REPLY');

      // Outsider cannot read owner's or editorB's notifications
      const listB = await request(app.getHttpServer())
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${editorB.accessToken}`)
        .expect(200);
      expect(listB.body.items.length).toBeGreaterThanOrEqual(2);
      const firstNotifId: string = listB.body.items[0].id;

      await request(app.getHttpServer())
        .patch(`/api/v1/notifications/${firstNotifId}/read`)
        .set('Authorization', `Bearer ${outsider.accessToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/api/v1/notifications/${firstNotifId}/read`)
        .set('Authorization', `Bearer ${editorB.accessToken}`)
        .expect(200);

      // Live member removal revokes active board subscription immediately
      const tempMember = await register('Temp Member', 'p3-temp-remove@example.com');
      await inviteAndAccept(workspaceId, tempMember, 'EDITOR');
      const sockTemp = connectSocket(baseUrl, tempMember.accessToken);
      try {
        await waitForEvent(sockTemp, 'connect');
        const tempJoined = waitForEvent(sockTemp, 'board:joined');
        sockTemp.emit('board:join', { boardId });
        await tempJoined;

        const membersRes = await request(app.getHttpServer())
          .get(`/api/v1/workspaces/${workspaceId}/members`)
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .expect(200);
        const tempRow = membersRes.body.find(
          (m: { userId: string }) => m.userId === tempMember.userId,
        );

        const revokedP = waitForEvent<{ boardId: string }>(sockTemp, 'board:access-revoked');
        await request(app.getHttpServer())
          .delete(`/api/v1/workspaces/${workspaceId}/members/${tempRow.id}`)
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .expect(200);

        expect((await revokedP).boardId).toBe(boardId);
      } finally {
        sockTemp.close();
      }
    } finally {
      sockOwner.close();
      sockEditorB.close();
      sockOutsider.close();
    }
  });

  it('indexes recently edited collaborative documents for immediate workspace search with tenant isolation and activity logs', async () => {
    const docRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/documents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'PostgreSQL Architecture Guide' })
      .expect(201);
    const documentId: string = docRes.body.id;

    const uniquePhrase = `ZirconiumConsensus${Date.now().toString(36)}`;
    const sock = connectSocket(baseUrl, owner.accessToken);
    try {
      await waitForEvent(sock, 'connect');
      const syncP = waitForEvent(sock, 'document:sync-response');
      sock.emit('document:join', { documentId });
      await syncP;

      const yDoc = new Y.Doc();
      yDoc.getXmlFragment('default').insert(0, [new Y.XmlText(uniquePhrase)]);
      const update = Y.encodeStateAsUpdate(yDoc);
      yDoc.destroy();

      const ackP = waitForEvent<{ persisted: boolean }>(sock, 'document:update-ack');
      sock.emit('document:update', {
        documentId,
        update,
        clientUpdateId: 'freshness-1',
        generation: 1,
      });
      expect((await ackP).persisted).toBe(true);
    } finally {
      sock.close();
    }

    // Immediate search freshness after durable update ack (no waiting for compaction)
    const searchRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/search?q=${encodeURIComponent(uniquePhrase)}`)
      .set('Authorization', `Bearer ${editorA.accessToken}`)
      .expect(200);

    expect(searchRes.body.items.some((r: { id: string }) => r.id === documentId)).toBe(true);

    // Outsider cannot see document in their own workspace search or access workspaceId search
    const otherSearch = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${otherWorkspaceId}/search?q=${encodeURIComponent(uniquePhrase)}`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .expect(200);
    expect(otherSearch.body.items).toHaveLength(0);

    await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/search?q=Architecture`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .expect(403);

    // Activity feed returns recorded events with pagination
    const actRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/activity?limit=10`)
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .expect(200);
    expect(actRes.body.items.length).toBeGreaterThan(0);
  });
});
