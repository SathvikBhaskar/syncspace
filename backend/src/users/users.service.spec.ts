import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  let prismaMock: {
    user: { findUnique: jest.Mock; update: jest.Mock };
    $transaction: jest.Mock;
  };
  let authServiceMock: {
    verifyPassword: jest.Mock;
    hashPassword: jest.Mock;
  };

  beforeEach(async () => {
    prismaMock = {
      user: { findUnique: jest.fn(), update: jest.fn() },
      $transaction: jest.fn(),
    };
    authServiceMock = {
      verifyPassword: jest.fn(),
      hashPassword: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuthService, useValue: authServiceMock },
      ],
    }).compile();

    service = moduleRef.get<UsersService>(UsersService);
  });

  it('rejects changing password to identical current password', async () => {
    await expect(
      service.changePassword('user-1', {
        currentPassword: 'Password123',
        newPassword: 'Password123',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects password change when currentPassword is incorrect', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      passwordHash: '$argon2id$hash',
    });
    authServiceMock.verifyPassword.mockResolvedValue(false);

    await expect(
      service.changePassword('user-1', {
        currentPassword: 'WrongPassword1',
        newPassword: 'NewPassword1',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('updates password hash and revokes all active refresh tokens atomically', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      passwordHash: '$argon2id$old',
    });
    authServiceMock.verifyPassword.mockResolvedValue(true);
    authServiceMock.hashPassword.mockResolvedValue('$argon2id$new');

    const userUpdate = jest.fn().mockResolvedValue({});
    const tokenUpdateMany = jest.fn().mockResolvedValue({ count: 3 });

    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: { update: userUpdate },
        refreshToken: { updateMany: tokenUpdateMany },
      }),
    );

    const result = await service.changePassword('user-1', {
      currentPassword: 'OldPassword1',
      newPassword: 'NewPassword2',
    });

    expect(result).toEqual({ revokedSessions: 3 });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        passwordHash: '$argon2id$new',
        tokenVersion: { increment: 1 },
      },
    });
    expect(tokenUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', revokedAt: null },
      }),
    );
  });
});
