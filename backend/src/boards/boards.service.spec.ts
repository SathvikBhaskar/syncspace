import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkspaceRole } from '../generated/prisma/client';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import {
  BoardsService,
  computeInsertedPosition,
  POSITION_STEP,
} from './boards.service';

describe('BoardsService', () => {
  let service: BoardsService;
  let prismaMock: {
    board: { findUnique: jest.Mock };
    workspaceMember: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let notificationsMock: {
    createInTransaction: jest.Mock;
    emitCommitted: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      board: { findUnique: jest.fn() },
      workspaceMember: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };
    notificationsMock = {
      createInTransaction: jest.fn().mockResolvedValue(null),
      emitCommitted: jest.fn(),
    };
    service = new BoardsService(
      prismaMock as unknown as PrismaService,
      notificationsMock as unknown as NotificationsService,
    );
  });

  it('computes gapped positions and flags rebalance only when adjacent gap <= 1', () => {
    expect(computeInsertedPosition([], 0)).toEqual({
      position: POSITION_STEP,
      needsRebalance: false,
    });
    expect(computeInsertedPosition([1024, 2048], 0)).toEqual({
      position: 512,
      needsRebalance: false,
    });
    expect(computeInsertedPosition([1024, 2048], 1)).toEqual({
      position: 1536,
      needsRebalance: false,
    });
    expect(computeInsertedPosition([1024, 2048], 2)).toEqual({
      position: 3072,
      needsRebalance: false,
    });
    expect(computeInsertedPosition([10, 11], 1)).toEqual({
      position: null,
      needsRebalance: true,
    });
  });

  it('prevents deleting a non-empty column unless moveToColumnId is provided on same board', async () => {
    prismaMock.board.findUnique.mockResolvedValue({
      id: 'b1',
      workspaceId: 'ws1',
      isArchived: false,
    });
    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.EDITOR,
    });
    prismaMock.$transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([]),
          boardColumn: {
            findFirst: jest.fn().mockResolvedValue({ id: 'c1', boardId: 'b1', name: 'To Do' }),
          },
          task: {
            findMany: jest.fn().mockResolvedValue([{ id: 't1' }]),
          },
        }),
    );

    await expect(service.deleteColumn('b1', 'c1', 'u1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('blocks VIEWER users from creating or updating boards', async () => {
    prismaMock.board.findUnique.mockResolvedValue({
      id: 'b1',
      workspaceId: 'ws1',
      isArchived: false,
    });
    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.VIEWER,
    });

    await expect(
      service.updateBoard('b1', 'u1', { name: 'Attempt Rename' }),
    ).rejects.toThrow(ForbiddenException);
  });
});
