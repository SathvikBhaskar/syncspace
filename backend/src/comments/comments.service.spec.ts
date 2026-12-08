import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkspaceRole } from '../generated/prisma/client';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { CommentsService, extractMentionedUserIds } from './comments.service';

describe('CommentsService', () => {
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const outsider = '33333333-3333-4333-8333-333333333333';

  let service: CommentsService;
  let prismaMock: {
    document: { findUnique: jest.Mock };
    task: { findUnique: jest.Mock };
    workspaceMember: { findUnique: jest.Mock };
    comment: { findUnique: jest.Mock; delete: jest.Mock };
    $transaction: jest.Mock;
  };
  let notificationsMock: {
    createInTransaction: jest.Mock;
    emitCommitted: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      document: { findUnique: jest.fn() },
      task: { findUnique: jest.fn() },
      workspaceMember: { findUnique: jest.fn() },
      comment: { findUnique: jest.fn(), delete: jest.fn() },
      $transaction: jest.fn(),
    };
    notificationsMock = {
      createInTransaction: jest.fn().mockResolvedValue({
        id: 'notif-1',
        userId: userB,
        workspaceId: 'ws-1',
        actorId: userA,
        type: 'MENTION',
        title: 't',
        message: 'm',
        entityType: 'document',
        entityId: 'doc-1',
        metadata: null,
        readAt: null,
        createdAt: new Date(),
      }),
      emitCommitted: jest.fn(),
    };

    service = new CommentsService(
      prismaMock as unknown as PrismaService,
      notificationsMock as unknown as NotificationsService,
    );
  });

  it('extracts deduplicated lowercase user IDs from mention markup', () => {
    const body = `Hey @[Bob](${userB}) and again @[Bob](${userB.toUpperCase()}) + @[Alice](${userA})`;
    expect(extractMentionedUserIds(body)).toEqual([userB, userA]);
  });

  it('rejects mentions targeting users outside the workspace', async () => {
    prismaMock.document.findUnique.mockResolvedValue({
      id: 'doc-1',
      workspaceId: 'ws-1',
      title: 'Design Spec',
    });
    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.EDITOR,
    });
    prismaMock.$transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          workspaceMember: {
            findMany: jest.fn().mockResolvedValue([]),
          },
        }),
    );

    await expect(
      service.createForTarget(
        { documentId: 'doc-1' },
        { id: userA, name: 'Alice' },
        { body: `Check @[Outsider](${outsider})` },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('enforces author-only edit and author/moderator-only delete permissions', async () => {
    prismaMock.comment.findUnique.mockResolvedValue({
      id: 'c-1',
      workspaceId: 'ws-1',
      documentId: 'doc-1',
      taskId: null,
      authorId: userA,
      parentId: null,
      mentionedUserIds: [],
    });
    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.EDITOR,
    });

    await expect(
      service.updateComment('c-1', { id: userB, name: 'Bob' }, { body: 'Hijack' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(service.deleteComment('c-1', userB)).rejects.toThrow(ForbiddenException);

    // ADMIN can moderate/delete another member's comment
    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.ADMIN,
    });
    prismaMock.comment.delete.mockResolvedValue({ id: 'c-1' });
    await expect(service.deleteComment('c-1', userB)).resolves.toEqual({
      deleted: true,
      id: 'c-1',
    });
  });
});
