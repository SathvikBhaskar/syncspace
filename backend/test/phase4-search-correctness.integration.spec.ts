import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import * as Y from 'yjs';
import { DocumentRoomManager } from '../src/collaboration/document-room.manager';
import { PrismaService } from '../src/prisma/prisma.service';
import { SearchService } from '../src/search/search.service';
import { createLiveTestApp, truncateTestDatabase } from './test-db.helper';

describe('Phase 4 Search Correctness & Optimization Parity (live Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let searchService: SearchService;
  let roomManager: DocumentRoomManager;

  let tokenA: string;
  let userAId: string;
  let workspaceA: string;
  let workspaceB: string;
  let docTextId: string;
  let docArchivedId: string;
  let boardId: string;
  let taskDescId: string;

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    searchService = app.get(SearchService);
    roomManager = app.get(DocumentRoomManager);

    await truncateTestDatabase(prisma);

    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Search A', email: 'search-a@example.com', password: 'StrongPassword1!' })
      .expect(201);
    tokenA = regA.body.accessToken;
    userAId = regA.body.user.id;

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Search B', email: 'search-b@example.com', password: 'StrongPassword1!' })
      .expect(201);

    const wsA = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Workspace Alpha' })
      .expect(201);
    workspaceA = wsA.body.id;

    const wsB = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${regB.body.accessToken}`)
      .send({ name: 'Workspace Beta Secret' })
      .expect(201);
    workspaceB = wsB.body.id;

    // Seed cross-workspace doc that must NEVER leak into workspaceA search.
    const docB = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceB}/documents`)
      .set('Authorization', `Bearer ${regB.body.accessToken}`)
      .send({ title: 'Kubernetes Secret CrossWorkspace' })
      .expect(201);
    const bDoc = new Y.Doc();
    bDoc.getText('content').insert(0, 'Confidential telemetry release roadmap');
    await roomManager.applyAndPersistUpdate(docB.body.id, regB.body.user.id, Y.encodeStateAsUpdate(bDoc));
    bDoc.destroy();

    // Workspace A seeded correctness corpus covering all 11 categories.
    const docMain = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceA}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Kubernetes Deployment Architecture' })
      .expect(201);
    docTextId = docMain.body.id;
    const dMain = new Y.Doc();
    dMain.getText('content').insert(
      0,
      'This operational handbook explains the distributed failover choreography and telemetry alerts.',
    );
    await roomManager.applyAndPersistUpdate(docTextId, userAId, Y.encodeStateAsUpdate(dMain));
    dMain.destroy();

    const docArch = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceA}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Archived Telemetry Notes' })
      .expect(201);
    docArchivedId = docArch.body.id;
    await request(app.getHttpServer())
      .post(`/api/v1/documents/${docArchivedId}/archive`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const board = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceA}/boards`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Platform Hardening Sprint Board', description: 'Latency benchmarks & release' })
      .expect(201);
    boardId = board.body.id;

    const firstColId = board.body.columns[0].id;
    const taskRes = await request(app.getHttpServer())
      .post(`/api/v1/boards/${boardId}/tasks`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        columnId: firstColId,
        title: 'Audit Postgres Checkpoint',
        description: 'Inspect the connection pooling behavior under failover burst load.',
      })
      .expect(201);
    taskDescId = taskRes.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches exact words, prefixes, misspellings, multiword, stop words, punctuation, body text, task descriptions, and board names in optimized and legacy modes', async () => {
    const cases: Array<{ label: string; q: string; expectedIds: string[] }> = [
      { label: 'exact match', q: 'Kubernetes', expectedIds: [docTextId] },
      { label: 'prefix match', q: 'kubern', expectedIds: [docTextId] },
      { label: 'misspelling / trigram', q: 'Kubernets', expectedIds: [docTextId] },
      { label: 'multiword across title+body', q: 'kubernetes choreography', expectedIds: [docTextId] },
      { label: 'stop words + content term', q: 'the choreography', expectedIds: [docTextId] },
      { label: 'pure stop word fallback', q: 'the', expectedIds: [docTextId, taskDescId] },
      { label: 'punctuation sanitized', q: 'Kubernetes! Deployment?', expectedIds: [docTextId] },
      { label: 'document body plainText', q: 'choreography', expectedIds: [docTextId] },
      { label: 'task description', q: 'pooling behavior', expectedIds: [taskDescId] },
      { label: 'board name', q: 'Platform Hardening', expectedIds: [boardId] },
    ];

    for (const c of cases) {
      const optRes = await searchService.searchWorkspace(workspaceA, c.q, { mode: 'optimized' });
      const legRes = await searchService.searchWorkspace(workspaceA, c.q, { mode: 'legacy' });

      const optIds = optRes.items.map((i) => i.id);
      const legIds = legRes.items.map((i) => i.id);

      for (const expectedId of c.expectedIds) {
        expect(optIds).toContain(expectedId);
        expect(legIds).toContain(expectedId);
      }

      // Archived & cross-workspace records must never leak.
      expect(optIds).not.toContain(docArchivedId);
      expect(optRes.items.every((i) => i.workspaceId === workspaceA)).toBe(true);
    }
  });

  it('preserves immediate search freshness right after committed Yjs edit', async () => {
    const uniqToken = `FreshToken${Date.now().toString(36)}`;
    const live = new Y.Doc();
    live.getText('content').insert(0, `Immediate commit visibility ${uniqToken}`);
    await roomManager.applyAndPersistUpdate(docTextId, userAId, Y.encodeStateAsUpdate(live));
    live.destroy();

    const httpRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceA}/search`)
      .query({ q: uniqToken })
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(httpRes.body.items.map((i: { id: string }) => i.id)).toContain(docTextId);
  });
});
