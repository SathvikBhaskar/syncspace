import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { createLiveTestApp, truncateTestDatabase } from './test-db.helper';

describe('Auth & Users Integration + Security Regression (real PostgreSQL + Redis)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let jwtService: JwtService;

  beforeAll(async () => {
    const setup = await createLiveTestApp();
    app = setup.app;
    prisma = setup.prisma;
    jwtService = app.get(JwtService);
    await truncateTestDatabase(prisma);
  });

  afterAll(async () => {
    await truncateTestDatabase(prisma);
    await app.close();
  });

  it('registers, prevents duplicate email, hashes password, and omits sensitive fields', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'Alice@Example.com',
        name: 'Alice Johnson',
        password: 'StrongPassword1!',
      })
      .expect(201);

    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user.email).toBe('alice@example.com');
    expect(res.body.user.passwordHash).toBeUndefined();

    const setCookie = res.headers['set-cookie'];
    expect(Array.isArray(setCookie)).toBe(true);
    expect(setCookie[0]).toContain('syncspace_refresh_token=');
    expect(setCookie[0]).toContain('HttpOnly');

    const dbUser = await prisma.user.findUnique({ where: { email: 'alice@example.com' } });
    expect(dbUser?.passwordHash.startsWith('$argon2id$')).toBe(true);

    // Duplicate registration rejected cleanly with 409.
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'alice@example.com',
        name: 'Alice Clone',
        password: 'StrongPassword1!',
      })
      .expect(409);
  });

  it('returns identical anti-enumeration error on unknown email vs wrong password', async () => {
    const unknownRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'StrongPassword1!' })
      .expect(401);

    const wrongPwRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'WrongPassword1!' })
      .expect(401);

    expect(unknownRes.body.message).toBe('Invalid email or password');
    expect(wrongPwRes.body.message).toBe('Invalid email or password');
  });

  it('rejects unauthenticated, invalid, and expired JWT requests', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer not.a.valid.jwt')
      .expect(401);

    const expiredJwt = await jwtService.signAsync(
      { sub: '00000000-0000-0000-0000-000000000001', email: 'alice@example.com', type: 'access', tv: 0 },
      { expiresIn: -10 },
    );

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredJwt}`)
      .expect(401);
  });

  it('enforces CSRF guard, rotates refresh tokens, and revokes entire family on reuse', async () => {
    const agent = request.agent(app.getHttpServer());

    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'StrongPassword1!' })
      .expect(200);

    const initialCookieHeader = loginRes.headers['set-cookie'][0];

    // Missing CSRF custom header blocked.
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookieHeader)
      .expect(403);

    // Disallowed Origin blocked.
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookieHeader)
      .set('X-Requested-With', 'SyncSpace')
      .set('Origin', 'https://evil.example.com')
      .expect(403);

    // Valid rotation succeeds and returns new cookie.
    const rotateRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookieHeader)
      .set('X-Requested-With', 'SyncSpace')
      .set('Origin', 'http://localhost:5173')
      .expect(200);

    const rotatedCookieHeader = rotateRes.headers['set-cookie'][0];
    expect(rotatedCookieHeader).not.toBe(initialCookieHeader);

    // Replaying the already-rotated initial refresh token triggers reuse detection -> 401.
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookieHeader)
      .set('X-Requested-With', 'SyncSpace')
      .expect(401);

    // Subsequent refresh using the rotated token in the compromised family MUST ALSO fail!
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', rotatedCookieHeader)
      .set('X-Requested-With', 'SyncSpace')
      .expect(401);
  });

  it('supports profile updates, blocks mass assignment, and revokes sessions on password change and logout-all', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'StrongPassword1!' })
      .expect(200);

    const accessToken = loginRes.body.accessToken as string;
    const cookie1 = loginRes.headers['set-cookie'][0];

    // Mass-assignment attempt blocked by ValidationPipe forbidNonWhitelisted.
    await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Alice Updated',
        email: 'hijacked@example.com',
      })
      .expect(400);

    const profileRes = await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Alice Updated',
        avatarColor: '#7c3aed',
      })
      .expect(200);

    expect(profileRes.body.name).toBe('Alice Updated');
    expect(profileRes.body.avatarColor).toBe('#7c3aed');
    expect(profileRes.body.email).toBe('alice@example.com');

    // Change password revokes all active refresh tokens.
    const pwRes = await request(app.getHttpServer())
      .patch('/api/v1/users/me/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        currentPassword: 'StrongPassword1!',
        newPassword: 'EvenStrongerPass2!',
      })
      .expect(200);

    expect(pwRes.body.revokedSessions).toBeGreaterThanOrEqual(1);

    // Old access token must also be rejected immediately after password change (tokenVersion bumped).
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);

    // Old refresh cookie is now rejected.
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'SyncSpace')
      .expect(401);

    // Login with new password succeeds, then logoutAll invalidates the unexpired access JWT immediately.
    const newLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'EvenStrongerPass2!' })
      .expect(200);

    const freshAccessToken = newLogin.body.accessToken as string;
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${freshAccessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${freshAccessToken}`)
      .expect(401);

    // Re-login and verify single-session logout revokes cookie.
    const thirdLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'EvenStrongerPass2!' })
      .expect(200);

    const cookie2 = thirdLogin.headers['set-cookie'][0];
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie2)
      .set('X-Requested-With', 'SyncSpace')
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie2)
      .set('X-Requested-With', 'SyncSpace')
      .expect(401);
  });
});
