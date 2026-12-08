import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface RecordActivityInput {
  workspaceId: string;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    txOrPrisma: Prisma.TransactionClient | PrismaService,
    input: RecordActivityInput,
  ) {
    return txOrPrisma.activityLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        metadata: input.metadata ?? undefined,
      },
    });
  }

  async listWorkspaceActivity(
    workspaceId: string,
    limit = 25,
    cursor?: string,
  ) {
    const take = Math.min(Math.max(limit, 1), 100);

    if (cursor) {
      const exists = await this.prisma.activityLog.findFirst({
        where: { id: cursor, workspaceId },
        select: { id: true },
      });
      if (!exists) {
        throw new BadRequestException('Invalid activity pagination cursor');
      }
    }

    const rows = await this.prisma.activityLog.findMany({
      where: { workspaceId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        workspaceId: true,
        actorId: true,
        action: true,
        entityType: true,
        entityId: true,
        metadata: true,
        createdAt: true,
        actor: {
          select: {
            id: true,
            name: true,
            avatarColor: true,
            avatarUrl: true,
          },
        },
      },
    });

    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? items[items.length - 1]!.id : null;

    return { items, nextCursor };
  }
}
