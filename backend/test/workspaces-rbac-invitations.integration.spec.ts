import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { createLiveTestApp, truncateTestDatabase } from './test-db.helper';

interface TestSession {
  accessToken: string;
  userId: string;
  email: string;
}

describe('Workspaces, RBAC & Invitations Integration (real PostgreSQL + Redis)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  let owner: TestSession;
  let admin: TestSession;
  let editor: TestSession;
  let viewer: TestSession;
  let outsider: TestSession;

  async function registerUser(name: string, email: string): Promise<TestSession> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name, email, password: 'StrongPassword1!' })
      .expect(201);
    return {
      accessToken: res.body.accessToken as string,
      userId: res.body.user.id as string,
      email: res.body.user.email as string,
    };
  }

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    await truncateTestDatabase(prisma);

    owner = await registerUser('Owner User', 'owner@example.com');
    admin = await registerUser('Admin User', 'admin@example.com');
    editor = await registerUser('Editor User', 'editor@example.com');
    viewer = await registerUser('Viewer User', 'viewer@example.com');
    outsider = await registerUser('Outsider User', 'outsider@example.com');
  });

  afterAll(async () => {
    await truncateTestDatabase(prisma);
    await app.close();
  });

  it('enforces workspace creation atomicity, isolation, RBAC matrix, invitations, and ownership transfer', async () => {
    // 1. Owner creates workspace.
    const wsRes = await request(app.getHttpServer())
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Alpha Workspace', description: 'Core engineering' })
      .expect(201);

    const workspaceId = wsRes.body.id as string;
    expect(wsRes.body.myRole).toBe('OWNER');
    expect(wsRes.body.memberCount).toBe(1);

    // Invalid workspace UUID returns 400.
    await request(app.getHttpServer())
      .get('/api/v1/workspaces/not-a-uuid')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(400);

    // Outsider sees 0 workspaces and cannot access Alpha Workspace (403).
    const outsiderList = await request(app.getHttpServer())
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .expect(200);
    expect(outsiderList.body).toEqual([]);

    await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .expect(403);

    // 2. Invitation security: cannot invite OWNER.
    await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: admin.email, role: 'OWNER' })
      .expect(403);

    // Owner invites Admin, Editor, Viewer.
    const invAdmin = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: admin.email, role: 'ADMIN' })
      .expect(201);

    const invEditor = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: editor.email, role: 'EDITOR' })
      .expect(201);

    const invViewer = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: viewer.email, role: 'VIEWER' })
      .expect(201);

    // Listing pending invitations never exposes tokenHash.
    const pendingList = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(pendingList.body).toHaveLength(3);
    expect(pendingList.body[0].tokenHash).toBeUndefined();

    // Outsider cannot accept Admin's email-bound invitation (403).
    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ token: invAdmin.body.token })
      .expect(403);

    // Admin, Editor, Viewer accept their respective invitations.
    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ token: invAdmin.body.token })
      .expect(200);

    // Replaying accepted invitation fails (409).
    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ token: invAdmin.body.token })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${editor.accessToken}`)
      .send({ token: invEditor.body.token })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .send({ token: invViewer.body.token })
      .expect(200);

    // 3. Test revoked and expired invitations.
    const invToRevoke = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: outsider.email, role: 'VIEWER' })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${workspaceId}/invitations/${invToRevoke.body.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ token: invToRevoke.body.token })
      .expect(400);

    const invToExpire = await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: outsider.email, role: 'VIEWER' })
      .expect(201);

    await prisma.workspaceInvitation.update({
      where: { id: invToExpire.body.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ token: invToExpire.body.token })
      .expect(400);

    const expiredRecord = await prisma.workspaceInvitation.findUnique({
      where: { id: invToExpire.body.id },
    });
    expect(expiredRecord?.status).toBe('EXPIRED');

    // 4. RBAC matrix enforcement.
    // ADMIN cannot invite another ADMIN (403).
    await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/invitations`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: outsider.email, role: 'ADMIN' })
      .expect(403);

    // EDITOR and VIEWER cannot update workspace settings (403).
    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${editor.accessToken}`)
      .send({ name: 'Hijacked Name' })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${viewer.accessToken}`)
      .send({ name: 'Hijacked Name' })
      .expect(403);

    // ADMIN can update workspace settings (200), but cannot delete workspace (403).
    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Alpha Workspace v2' })
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(403);

    // Fetch members to get memberIds.
    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const ownerMember = membersRes.body.find((m: { userId: string }) => m.userId === owner.userId);
    const adminMember = membersRes.body.find((m: { userId: string }) => m.userId === admin.userId);
    const editorMember = membersRes.body.find((m: { userId: string }) => m.userId === editor.userId);

    // Vertical escalation blocked: ADMIN cannot promote EDITOR to ADMIN or OWNER, nor modify OWNER.
    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/members/${editorMember.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ role: 'ADMIN' })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/members/${ownerMember.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ role: 'VIEWER' })
      .expect(403);

    // Last-owner protection: OWNER cannot remove themselves.
    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${workspaceId}/members/${ownerMember.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(403);

    // 5. Immediate enforcement when role changes without refreshing JWT!
    // Owner downgrades Admin -> VIEWER; Admin's existing JWT is immediately blocked from PATCH workspace.
    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/members/${adminMember.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ role: 'VIEWER' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Should Be Blocked Immediately' })
      .expect(403);

    // 6. Ownership transfer (OWNER -> EDITOR becomes new OWNER, old OWNER becomes ADMIN).
    await request(app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/transfer-ownership`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ newOwnerUserId: editor.userId })
      .expect(200);

    // Old owner (now ADMIN) can no longer delete workspace, new owner can!
    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${editor.accessToken}`)
      .expect(200);
  });
});
