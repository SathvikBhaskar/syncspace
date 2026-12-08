import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  let controller: HealthController;
  let prismaMock: { isHealthy: jest.Mock<Promise<boolean>, []> };
  let redisMock: { isHealthy: jest.Mock<Promise<boolean>, []> };

  beforeEach(async () => {
    prismaMock = { isHealthy: jest.fn<Promise<boolean>, []>() };
    redisMock = { isHealthy: jest.fn<Promise<boolean>, []>() };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisMock },
      ],
    }).compile();

    controller = moduleRef.get<HealthController>(HealthController);
  });

  it('returns status ok when PostgreSQL and Redis are up', async () => {
    prismaMock.isHealthy.mockResolvedValue(true);
    redisMock.isHealthy.mockResolvedValue(true);

    const result = await controller.check();

    expect(result.status).toBe('ok');
    expect(result.services).toEqual({ database: 'up', redis: 'up' });
  });

  it('throws ServiceUnavailableException when database is down', async () => {
    prismaMock.isHealthy.mockResolvedValue(false);
    redisMock.isHealthy.mockResolvedValue(true);

    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws ServiceUnavailableException when redis is down', async () => {
    prismaMock.isHealthy.mockResolvedValue(true);
    redisMock.isHealthy.mockResolvedValue(false);

    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });
});
