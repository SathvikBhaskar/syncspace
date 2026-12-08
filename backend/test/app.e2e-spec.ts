import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

describe('Health endpoint (e2e)', () => {
  let app: INestApplication<App>;

  const prismaMock = {
    isHealthy: async () => true,
  };

  const redisMock = {
    isHealthy: async () => true,
  };

  beforeEach(async () => {
    process.env.DATABASE_URL ??= 'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_dev?schema=public';
    process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-minimum-32-characters-long';
    process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-minimum-32-characters-long';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(RedisService)
      .useValue(redisMock)
      .compile();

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
  });

  afterEach(async () => {
    await app.close();
  });

  it('/api/v1/health (GET) returns ok when dependencies are mocked healthy', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.services).toEqual({ database: 'up', redis: 'up' });
  });
});
