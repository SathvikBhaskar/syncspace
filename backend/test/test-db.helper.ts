import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { App } from 'supertest/types';

export function configureTestEnv(): void {
  const testDbUrl =
    process.env.TEST_DATABASE_URL ??
    'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_test?schema=public';

  if (!testDbUrl.includes('syncspace_test')) {
    throw new Error(
      `Refusing to run integration tests against non-test database: ${testDbUrl}`,
    );
  }

  process.env.DATABASE_URL = testDbUrl;
  process.env.REDIS_HOST = process.env.REDIS_HOST ?? 'localhost';
  process.env.REDIS_PORT = process.env.REDIS_PORT ?? '6380';
  process.env.REDIS_DB = '1';
  process.env.PORT = '3001';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.JWT_ACCESS_SECRET =
    process.env.JWT_ACCESS_SECRET ?? 'test-access-secret-minimum-32-characters-long';
  process.env.JWT_ACCESS_EXPIRES_IN = '15m';
  process.env.JWT_REFRESH_SECRET =
    process.env.JWT_REFRESH_SECRET ?? 'test-refresh-secret-minimum-32-characters-long';
  process.env.JWT_REFRESH_EXPIRES_IN = '7d';
  process.env.THROTTLE_LIMIT = '1000';
  process.env.THROTTLE_AUTH_LIMIT = '1000';
}

export async function createLiveTestApp(): Promise<{
  app: INestApplication<App>;
  prisma: import('../src/prisma/prisma.service').PrismaService;
}> {
  configureTestEnv();

  // Dynamic import ensures THROTTLE_AUTH_LIMIT is read before AuthController decorators bind.
  const [{ AppModule }, { AllExceptionsFilter }, { PrismaService }] = await Promise.all([
    import('../src/app.module'),
    import('../src/common/filters/all-exceptions.filter'),
    import('../src/prisma/prisma.service'),
  ]);

  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.init();
  const prisma = app.get(PrismaService);
  return { app, prisma };
}

export async function truncateTestDatabase(
  prisma: import('../src/prisma/prisma.service').PrismaService,
): Promise<void> {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('syncspace_test')) {
    throw new Error('Safety check failed: refusing to truncate non-test database');
  }

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      activity_logs,
      notifications,
      comments,
      tasks,
      board_columns,
      boards,
      document_versions,
      document_updates,
      documents,
      workspace_invitations,
      workspace_members,
      workspaces,
      refresh_tokens,
      users
    RESTART IDENTITY CASCADE;
  `);
}
