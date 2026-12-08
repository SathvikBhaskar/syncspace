import { NotFoundException } from '@nestjs/common';
import { NotificationType, type Prisma } from '../generated/prisma/client';
import type { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import type { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prismaMock: {
    notification: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
  };
  let eventsMock: {
    emitNotificationCreated: jest.Mock;
    emitNotificationRead: jest.Mock;
    emitNotificationReadAll: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      notification: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    eventsMock = {
      emitNotificationCreated: jest.fn(),
      emitNotificationRead: jest.fn(),
      emitNotificationReadAll: jest.fn(),
    };
    service = new NotificationsService(
      prismaMock as unknown as PrismaService,
      eventsMock as unknown as CollaborationEventsService,
    );
  });

  it('skips creating self-notifications when actorId equals userId', async () => {
    const createMock = jest.fn();
    const tx = {
      notification: {
        create: createMock,
        createMany: jest.fn(),
        findUnique: jest.fn(),
      },
    } as unknown as Prisma.TransactionClient;

    const result = await service.createInTransaction(tx, {
      userId: 'u1',
      actorId: 'u1',
      workspaceId: 'ws-1',
      type: NotificationType.MENTION,
      title: 'Mentioned',
      message: 'msg',
      entityType: 'document',
      entityId: 'doc-1',
    });

    expect(result).toBeNull();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('deduplicates notifications cleanly with skipDuplicates when dedupeKey matches', async () => {
    const createManyMock = jest.fn().mockResolvedValue({ count: 0 });
    const tx = {
      notification: {
        create: jest.fn(),
        createMany: createManyMock,
        findUnique: jest.fn(),
      },
    } as unknown as Prisma.TransactionClient;

    const result = await service.createInTransaction(tx, {
      userId: 'u2',
      actorId: 'u1',
      workspaceId: 'ws-1',
      type: NotificationType.MENTION,
      title: 'Mentioned',
      message: 'msg',
      entityType: 'document',
      entityId: 'doc-1',
      dedupeKey: 'mention:c1:u2',
    });

    expect(createManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(result).toBeNull();
  });

  it('rejects reading notifications belonging to another user and emits event on markAsRead', async () => {
    prismaMock.notification.findFirst.mockResolvedValueOnce(null);
    await expect(service.markAsRead('u1', 'n-other')).rejects.toThrow(NotFoundException);

    prismaMock.notification.findFirst.mockResolvedValueOnce({
      id: 'n1',
      userId: 'u1',
      readAt: null,
    });
    prismaMock.notification.update.mockResolvedValueOnce({
      id: 'n1',
      userId: 'u1',
      workspaceId: 'ws-1',
      actorId: 'u2',
      type: NotificationType.TASK_ASSIGNED,
      title: 'Task assigned',
      message: 'Alice assigned Task A',
      entityType: 'task',
      entityId: 't1',
      metadata: null,
      readAt: new Date(),
      createdAt: new Date(),
    });

    await service.markAsRead('u1', 'n1');
    expect(eventsMock.emitNotificationRead).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', notificationId: 'n1' }),
    );
  });
});
