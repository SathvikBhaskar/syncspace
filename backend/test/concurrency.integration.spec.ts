import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { createLiveTestApp, truncateTestDatabase } from './test-db.helper';

describe('Phase 1 Concurrency Safety Integration (real PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    await truncateTestDatabase(prisma);
  });

  afterAll(async () => {
    await truncateTestDatabase(prisma);
    await app.close();
  });

  it('prevents duplicate refresh chains under concurrent refresh requests with the same token', async () => {
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Race Refresh User',
        email: 'race-refresh@example.com',
        password: 'StrongPassword1!',
      })
      .expect(201);

    const cookie = reg.headers['set-cookie'][0];

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app.getHttpServer())
          .post('/api/v1/auth/refresh')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'SyncSpace'),
      ),
    );

    const successes = responses.filter((r) => r.status === 200);
    const rejections = responses.filter((r) => r.status === 401);

    expect(successes.length).toBeLessThanOrEqual(1);
    expect(successes.length + rejections.length).toBe(5);
  });

  it('allows exactly one workspace membership when identical invitation token is accepted concurrently', async () => {
    const ownerReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Inv Owner',
        email: 'conc-owner@example.com',
        password: 'StrongPassword1!',
      })
      .expect(201);

    const inviteeReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Inv Target',
        email: 'conc-target@example.com',
        password: 'StrongPassword1!',
      })
      .expect(201);

    const wsRes = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerReg.body.accessToken}`)
      .send({ name: 'Concurrency WS' })
      .expect(201);

    const invRes = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${wsRes.body.id}/invitations`)
      .set('Authorization', `Bearer ${ownerReg.body.accessToken}`)
      .send({ email: 'conc-target@example.com', role: 'EDITOR' })
      .expect(201);

    const acceptResponses = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app.getHttpServer())
          .post('/api/v1/invitations/accept')
          .set('Authorization', `Bearer ${inviteeReg.body.accessToken}`)
          .send({ token: invRes.body.token }),
      ),
    );

    const okCount = acceptResponses.filter((r) => r.status === 200).length;
    expect(okCount).toBe(1);

    const memberRows = await prisma.workspaceMember.findMany({
      where: {
        workspaceId: wsRes.body.id,
        userId: inviteeReg.body.user.id,
      },
    });
    expect(memberRows).toHaveLength(1);
  });

  it('preserves single OWNER invariant under concurrent transfer-ownership requests', async () => {
    const ownerRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Transfer Owner',
        email: 'xfer-owner@example.com',
        password: 'StrongPassword1!',
      })
      .expect(201);

    const userB = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Candidate B',
        email: 'xfer-b@example.com',
        password: 'StrongPassword1!',
      })
      .expect(201);

    const userC = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Candidate C',
        email: 'xfer-c@example.com',
        password: 'StrongPassword1!',
      })
      .expect(201);

    const wsRes = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerRes.body.accessToken}`)
      .send({ name: 'Transfer Race WS' })
      .expect(201);

    const wsId = wsRes.body.id as string;

    for (const candidate of [userB, userC]) {
      const inv = await request(app.getHttpServer())
        .post(`/api/v1/workspaces/${wsId}/invitations`)
        .set('Authorization', `Bearer ${ownerRes.body.accessToken}`)
        .send({ email: candidate.body.user.email, role: 'ADMIN' })
        .expect(201);

      await request(app.getHttpServer())
        .post('/api/v1/invitations/accept')
        .set('Authorization', `Bearer ${candidate.body.accessToken}`)
        .send({ token: inv.body.token })
        .expect(200);
    }

    const transfers = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/workspaces/${wsId}/transfer-ownership`)
        .set('Authorization', `Bearer ${ownerRes.body.accessToken}`)
        .send({ newOwnerUserId: userB.body.user.id }),
      request(app.getHttpServer())
        .post(`/api/v1/workspaces/${wsId}/transfer-ownership`)
        .set('Authorization', `Bearer ${ownerRes.body.accessToken}`)
        .send({ newOwnerUserId: userC.body.user.id }),
    ]);

    const transferSuccesses = transfers.filter((r) => r.status === 200);
    expect(transferSuccesses).toHaveLength(1);

    const wsAfter = await prisma.workspace.findUnique({ where: { id: wsId } });
    const ownersAfter = await prisma.workspaceMember.findMany({
      where: { workspaceId: wsId, role: 'OWNER' },
    });
    expect(ownersAfter).toHaveLength(1);
    expect(ownersAfter[0].userId).toBe(wsAfter?.ownerId);
  });
});
