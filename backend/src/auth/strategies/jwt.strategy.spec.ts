import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy, type JwtPayload } from './jwt.strategy';
import type { PrismaService } from '../../prisma/prisma.service';

describe('JwtStrategy', () => {
  const baseUser = {
    id: 'user-1',
    email: 'alice@example.com',
    name: 'Alice',
    avatarColor: '#2563eb',
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    tokenVersion: 2,
  };

  let prismaMock: { user: { findUnique: jest.Mock } };
  let strategy: JwtStrategy;

  beforeEach(() => {
    prismaMock = {
      user: {
        findUnique: jest.fn().mockResolvedValue(baseUser),
      },
    };
    const configServiceMock = {
      getOrThrow: jest.fn().mockReturnValue('test-secret-minimum-32-characters-long'),
    } as unknown as ConfigService;

    strategy = new JwtStrategy(
      configServiceMock,
      prismaMock as unknown as PrismaService,
    );
  });

  it('returns safe user when payload type and tokenVersion match', async () => {
    const result = await strategy.validate({
      sub: 'user-1',
      email: 'alice@example.com',
      type: 'access',
      tv: 2,
    });

    expect(result.id).toBe('user-1');
    expect((result as unknown as { tokenVersion?: number }).tokenVersion).toBeUndefined();
  });

  it('rejects access token with stale or mismatched tokenVersion', async () => {
    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'alice@example.com',
        type: 'access',
        tv: 1,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects legacy access token missing numeric tv claim', async () => {
    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'alice@example.com',
        type: 'access',
      } as unknown as JwtPayload),
    ).rejects.toThrow(UnauthorizedException);
  });
});
