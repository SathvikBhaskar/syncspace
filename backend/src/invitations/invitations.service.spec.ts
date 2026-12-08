import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { InvitationStatus, WorkspaceRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationsService } from './invitations.service';

describe('InvitationsService', () => {
  let service: InvitationsService;
  let prismaMock: {
    workspaceInvitation: { findFirst: jest.Mock; updateMany: jest.Mock; findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  const userBob: AuthenticatedUser = {
    id: 'user-bob',
    email: 'bob@example.com',
    name: 'Bob',
    avatarColor: '#059669',
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    prismaMock = {
      workspaceInvitation: {
        findFirst: jest.fn(),
        updateMany: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        InvitationsService,
        { provide: PrismaService, useValue: prismaMock },
        {
          provide: ConfigService,
          useValue: { get: (_key: string, def: string) => def },
        },
      ],
    }).compile();

    service = moduleRef.get<InvitationsService>(InvitationsService);
  });

  it('forbids ADMIN from inviting another ADMIN or OWNER', async () => {
    await expect(
      service.createInvitation('ws-1', 'user-1', WorkspaceRole.ADMIN, {
        email: 'new@example.com',
        role: WorkspaceRole.ADMIN,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createInvitation('ws-1', 'user-1', WorkspaceRole.OWNER, {
        email: 'new@example.com',
        role: WorkspaceRole.OWNER,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects accepting invitation issued to a different email', async () => {
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        workspaceInvitation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv-1',
            workspaceId: 'ws-1',
            email: 'someoneelse@example.com',
            role: WorkspaceRole.EDITOR,
            status: InvitationStatus.PENDING,
            expiresAt: new Date(Date.now() + 60_000),
            workspace: { id: 'ws-1', name: 'Core', slug: 'core' },
          }),
        },
      }),
    );

    await expect(service.acceptInvitation('some-valid-token-value', userBob)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects expired invitation and transitions it to EXPIRED', async () => {
    const invUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    (prismaMock as { workspaceInvitation: Record<string, jest.Mock> }).workspaceInvitation.updateMany =
      invUpdateMany;
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        workspaceInvitation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv-2',
            workspaceId: 'ws-1',
            email: 'bob@example.com',
            role: WorkspaceRole.EDITOR,
            status: InvitationStatus.PENDING,
            expiresAt: new Date(Date.now() - 5_000),
            workspace: { id: 'ws-1', name: 'Core', slug: 'core' },
          }),
        },
      }),
    );

    await expect(service.acceptInvitation('some-expired-token-value', userBob)).rejects.toThrow(
      BadRequestException,
    );
    expect(invUpdateMany).toHaveBeenCalledWith({
      where: { id: 'inv-2', status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.EXPIRED },
    });
  });

  it('rejects replayed ACCEPTED invitation with ConflictException', async () => {
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        workspaceInvitation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv-3',
            workspaceId: 'ws-1',
            email: 'bob@example.com',
            role: WorkspaceRole.EDITOR,
            status: InvitationStatus.ACCEPTED,
            expiresAt: new Date(Date.now() + 60_000),
            workspace: { id: 'ws-1', name: 'Core', slug: 'core' },
          }),
        },
      }),
    );

    await expect(service.acceptInvitation('some-replayed-token-value', userBob)).rejects.toThrow(
      ConflictException,
    );
  });
});
