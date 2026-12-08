import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import { NotificationType, type Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateNotificationInput {
  userId: string;
  workspaceId: string;
  actorId?: string | null;
  type: NotificationType;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  dedupeKey?: string;
  metadata?: Prisma.InputJsonValue;
}

export interface PersistedNotificationRecord {
  id: string;
  userId: string;
  workspaceId: string;
  actorId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  metadata: unknown;
  readAt: Date | null;
  createdAt: Date;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
  ) {}

  /**
   * Persist a notification atomically within an active Prisma transaction.
   * Uses createMany({ skipDuplicates: true }) when dedupeKey is provided so duplicate
   * delivery keys never abort the surrounding PostgreSQL transaction.
   */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    input: CreateNotificationInput,
  ): Promise<PersistedNotificationRecord | null> {
    if (input.actorId && input.actorId === input.userId) {
      return null;
    }

    const id = randomUUID();

    if (input.dedupeKey) {
      const inserted = await tx.notification.createMany({
        data: [
          {
            id,
            userId: input.userId,
            workspaceId: input.workspaceId,
            actorId: input.actorId ?? null,
            type: input.type,
            title: input.title,
            message: input.message,
            entityType: input.entityType,
            entityId: input.entityId,
            dedupeKey: input.dedupeKey,
            metadata: input.metadata ?? undefined,
          },
        ],
        skipDuplicates: true,
      });

      if (inserted.count === 0) {
        return null;
      }

      return tx.notification.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          workspaceId: true,
          actorId: true,
          type: true,
          title: true,
          message: true,
          entityType: true,
          entityId: true,
          metadata: true,
          readAt: true,
          createdAt: true,
        },
      });
    }

    return tx.notification.create({
      data: {
        id,
        userId: input.userId,
        workspaceId: input.workspaceId,
        actorId: input.actorId ?? null,
        type: input.type,
        title: input.title,
        message: input.message,
        entityType: input.entityType,
        entityId: input.entityId,
        metadata: input.metadata ?? undefined,
      },
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        actorId: true,
        type: true,
        title: true,
        message: true,
        entityType: true,
        entityId: true,
        metadata: true,
        readAt: true,
        createdAt: true,
      },
    });
  }

  emitCommitted(records: Array<PersistedNotificationRecord | null | undefined>): void {
    for (const record of records) {
      if (!record) continue;
      this.collabEvents?.emitNotificationCreated({
        id: record.id,
        userId: record.userId,
        workspaceId: record.workspaceId,
        actorId: record.actorId,
        type: record.type,
        title: record.title,
        message: record.message,
        entityType: record.entityType,
        entityId: record.entityId,
        metadata: record.metadata,
        readAt: record.readAt,
        createdAt: record.createdAt,
      });
    }
  }

  async listForUser(
    userId: string,
    options: { unreadOnly?: boolean; limit?: number; cursor?: string } = {},
  ) {
    const take = Math.min(Math.max(options.limit ?? 20, 1), 100);

    if (options.cursor) {
      const exists = await this.prisma.notification.findFirst({
        where: { id: options.cursor, userId },
        select: { id: true },
      });
      if (!exists) {
        throw new BadRequestException('Invalid notification pagination cursor');
      }
    }

    const where: Prisma.NotificationWhereInput = {
      userId,
      // Enforce live workspace membership isolation so revoked/removed members
      // cannot view protected workspace notifications retroactively.
      workspace: {
        members: {
          some: { userId },
        },
      },
      ...(options.unreadOnly ? { readAt: null } : {}),
    };

    const rows = await this.prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        actorId: true,
        type: true,
        title: true,
        message: true,
        entityType: true,
        entityId: true,
        metadata: true,
        readAt: true,
        createdAt: true,
        actor: {
          select: {
            id: true,
            name: true,
            avatarColor: true,
          },
        },
        workspace: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? items[items.length - 1]!.id : null;

    return { items, nextCursor };
  }

  async getUnreadCount(userId: string): Promise<{ unreadCount: number }> {
    const unreadCount = await this.prisma.notification.count({
      where: {
        userId,
        readAt: null,
        workspace: {
          members: {
            some: { userId },
          },
        },
      },
    });
    return { unreadCount };
  }

  async markAsRead(userId: string, notificationId: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
      select: {
        id: true,
        userId: true,
        readAt: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Notification not found');
    }

    if (existing.readAt) {
      return this.prisma.notification.findUnique({
        where: { id: existing.id },
        select: {
          id: true,
          userId: true,
          workspaceId: true,
          actorId: true,
          type: true,
          title: true,
          message: true,
          entityType: true,
          entityId: true,
          metadata: true,
          readAt: true,
          createdAt: true,
        },
      });
    }

    const now = new Date();
    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: now },
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        actorId: true,
        type: true,
        title: true,
        message: true,
        entityType: true,
        entityId: true,
        metadata: true,
        readAt: true,
        createdAt: true,
      },
    });

    this.collabEvents?.emitNotificationRead({
      userId,
      notificationId: updated.id,
      readAt: now,
    });

    return updated;
  }

  async markAllAsRead(userId: string): Promise<{ updatedCount: number; readAt: Date }> {
    const now = new Date();
    const res = await this.prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
      },
      data: { readAt: now },
    });

    if (res.count > 0) {
      this.collabEvents?.emitNotificationReadAll({
        userId,
        readAt: now,
      });
    }

    return { updatedCount: res.count, readAt: now };
  }
}
