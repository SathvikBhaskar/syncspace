import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, parseDurationToMs } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let prismaMock: {
    user: { findUnique: jest.Mock; create: jest.Mock };
    refreshToken: { create: jest.Mock; findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
    $transaction: jest.Mock;
  };
  let jwtServiceMock: { signAsync: jest.Mock };

  beforeEach(async () => {
    prismaMock = {
      user: { findUnique: jest.fn(), create: jest.fn() },
      refreshToken: {
        create: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    jwtServiceMock = {
      signAsync: jest.fn().mockResolvedValue('signed-access-jwt'),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtService, useValue: jwtServiceMock },
        {
          provide: ConfigService,
          useValue: {
            get: (_key: string, def: string) => def,
          },
        },
      ],
    }).compile();

    service = moduleRef.get<AuthService>(AuthService);
  });

  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await service.hashPassword('StrongPass123!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    await expect(service.verifyPassword(hash, 'StrongPass123!')).resolves.toBe(true);
    await expect(service.verifyPassword(hash, 'WrongPass123!')).resolves.toBe(false);
  });

  it('hashes refresh tokens deterministically with SHA-256 and never matches raw', () => {
    const raw = service.generateOpaqueToken();
    const hashed = service.hashToken(raw);
    expect(hashed).toHaveLength(64);
    expect(hashed).not.toBe(raw);
    expect(service.hashToken(raw)).toBe(hashed);
  });

  it('rejects duplicate registration with ConflictException', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: 'existing-id' });

    await expect(
      service.register({
        email: 'Alice@Example.com',
        name: 'Alice',
        password: 'StrongPass123!',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('returns uniform UnauthorizedException for non-existent user login', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);

    await expect(
      service.login({
        email: 'missing@example.com',
        password: 'StrongPass123!',
      }),
    ).rejects.toThrow(new UnauthorizedException('Invalid email or password'));
  });

  it('revokes entire token family when refresh token reuse is detected', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        refreshToken: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'tok-1',
            familyId: 'fam-1',
            revokedAt: new Date(Date.now() - 10_000),
            expiresAt: new Date(Date.now() + 60_000),
            user: { id: 'u1', email: 'a@b.com', name: 'A', avatarColor: '#2563eb', avatarUrl: null, createdAt: new Date(), updatedAt: new Date() },
          }),
          updateMany,
        },
      }),
    );

    await expect(service.refresh('raw-reused-token')).rejects.toThrow(
      new UnauthorizedException('Refresh token reuse detected; session revoked'),
    );
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { familyId: 'fam-1', revokedAt: null },
      }),
    );
  });

  it('increments user tokenVersion and revokes refresh tokens atomically on logoutAll', async () => {
    const userUpdate = jest.fn().mockResolvedValue({ id: 'u1', tokenVersion: 1 });
    const tokenUpdateMany = jest.fn().mockResolvedValue({ count: 2 });
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: { update: userUpdate },
        refreshToken: { updateMany: tokenUpdateMany },
      }),
    );

    const count = await service.logoutAll('u1');
    expect(count).toBe(2);
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { tokenVersion: { increment: 1 } },
    });
    expect(tokenUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1', revokedAt: null },
      }),
    );
  });

  it('parses duration strings cleanly', () => {
    expect(parseDurationToMs('15m', 1000)).toBe(900_000);
    expect(parseDurationToMs('7d', 1000)).toBe(604_800_000);
    expect(parseDurationToMs('invalid', 5000)).toBe(5000);
  });
});
