import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

describe('Infrastructure integration (real PostgreSQL + Redis)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let redis: RedisService;

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';
    process.env.REDIS_HOST = process.env.REDIS_HOST ?? 'localhost';
    process.env.REDIS_PORT = process.env.REDIS_PORT ?? '6380';
    process.env.REDIS_DB = '1';
    process.env.PORT = '3001';
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ?? 'test-access-secret-minimum-32-characters-long';
    process.env.JWT_REFRESH_SECRET =
      process.env.JWT_REFRESH_SECRET ?? 'test-refresh-secret-minimum-32-characters-long';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health reports live PostgreSQL and Redis as up', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(res.body.status).toBe('ok');
    expect(res.body.services).toEqual({
      database: 'up',
      redis: 'up',
    });
  });

  it('verifies real PostgreSQL tables exist from Prisma migration', async () => {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    `;
    const tableNames = tables.map((t) => t.tablename);

    expect(tableNames).toEqual(
      expect.arrayContaining([
        'users',
        'refresh_tokens',
        'workspaces',
        'workspace_members',
        'workspace_invitations',
        'documents',
        'document_updates',
        'document_versions',
        'boards',
        'board_columns',
        'tasks',
        'comments',
        'notifications',
        'activity_logs',
      ]),
    );
  });

  it('verifies Redis read/write round-trip on test DB 1', async () => {
    const key = `syncspace:infra-probe:${Date.now()}`;
    await redis.client.set(key, 'alive', 'EX', 10);
    const val = await redis.client.get(key);
    await redis.client.del(key);

    expect(val).toBe('alive');
  });

  it('GET /api/v1/health returns 503 degraded when a dependency check fails', async () => {
    const spy = jest.spyOn(redis, 'isHealthy').mockResolvedValueOnce(false);

    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(503);

    expect(res.body.status).toBe('degraded');
    expect(res.body.services).toEqual({
      database: 'up',
      redis: 'down',
    });

    spy.mockRestore();
  });
});
