import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkspaceRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WorkspacesService } from './workspaces.service';

describe('WorkspacesService', () => {
  let service: WorkspacesService;
  let prismaMock: {
    workspace: { findUnique: jest.Mock; delete: jest.Mock };
    workspaceMember: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prismaMock = {
      workspace: { findUnique: jest.fn(), delete: jest.fn() },
      workspaceMember: { findMany: jest.fn() },
      $transaction: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        WorkspacesService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = moduleRef.get<WorkspacesService>(WorkspacesService);
  });

  it('creates workspace, OWNER membership, and activity log atomically', async () => {
    prismaMock.workspace.findUnique.mockResolvedValue(null);
    const workspaceCreate = jest.fn().mockResolvedValue({
      id: 'ws-1',
      name: 'Core Team',
      slug: 'core-team',
      description: null,
      ownerId: 'user-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const memberCreate = jest.fn().mockResolvedValue({});
    const logCreate = jest.fn().mockResolvedValue({});

    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        workspace: { create: workspaceCreate },
        workspaceMember: { create: memberCreate },
        activityLog: { create: logCreate },
      }),
    );

    const result = await service.create('user-1', { name: 'Core Team' });

    expect(result.myRole).toBe(WorkspaceRole.OWNER);
    expect(result.memberCount).toBe(1);
    expect(memberCreate).toHaveBeenCalledWith({
      data: {
        workspaceId: 'ws-1',
        userId: 'user-1',
        role: WorkspaceRole.OWNER,
      },
    });
    expect(logCreate).toHaveBeenCalledTimes(1);
  });

  it('forbids assigning OWNER via updateMemberRole', async () => {
    await expect(
      service.updateMemberRole(
        'ws-1',
        'mem-2',
        'user-1',
        WorkspaceRole.OWNER,
        WorkspaceRole.OWNER,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('prevents removing the workspace owner (last-owner protection)', async () => {
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        workspaceMember: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'mem-owner',
            workspaceId: 'ws-1',
            userId: 'user-1',
            role: WorkspaceRole.OWNER,
          }),
        },
      }),
    );

    await expect(
      service.removeMember('ws-1', 'mem-owner', 'user-1', WorkspaceRole.OWNER),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects transferring ownership to self or non-member', async () => {
    await expect(
      service.transferOwnership('ws-1', 'user-1', 'user-1'),
    ).rejects.toThrow(BadRequestException);

    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        workspaceMember: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({ id: 'm1', role: WorkspaceRole.OWNER })
            .mockResolvedValueOnce(null),
        },
      }),
    );

    await expect(
      service.transferOwnership('ws-1', 'user-1', 'user-999'),
    ).rejects.toThrow(NotFoundException);
  });
});
