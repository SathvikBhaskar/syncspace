import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import { NotificationType, WorkspaceRole } from '../generated/prisma/client';
import {
  NotificationsService,
  type PersistedNotificationRecord,
} from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { hasPermissions, WorkspacePermission } from '../workspaces/permissions';
import type { CreateCommentDto } from './dto/create-comment.dto';
import type { UpdateCommentDto } from './dto/update-comment.dto';

const MENTION_TOKEN_REGEX =
  /@\[[^\]]{1,80}\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

const AUTHOR_SELECT = {
  id: true,
  name: true,
  avatarColor: true,
  avatarUrl: true,
} as const;

export function extractMentionedUserIds(body: string): string[] {
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  MENTION_TOKEN_REGEX.lastIndex = 0;
  while ((match = MENTION_TOKEN_REGEX.exec(body)) !== null) {
    seen.add(match[1].toLowerCase());
  }
  return Array.from(seen);
}

export function sanitizeCommentBody(raw: string): string {
  // Remove ASCII control characters except newlines/tabs while preserving safe text content.
  let stripped = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      stripped += raw[i];
    }
  }
  const cleaned = stripped.trim();
  if (!cleaned) {
    throw new BadRequestException('Comment body cannot be empty');
  }
  return cleaned;
}

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly activityService?: ActivityService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
  ) {}

  async listForTarget(
    target: { documentId?: string; taskId?: string },
    userId: string,
    limit = 20,
    cursor?: string,
  ) {
    const resolved = await this.resolveTargetContext(
      target,
      userId,
      WorkspacePermission.CONTENT_READ,
    );

    const take = Math.min(Math.max(limit, 1), 100);
    const baseWhere = target.documentId
      ? { documentId: target.documentId, workspaceId: resolved.workspaceId, parentId: null }
      : { taskId: target.taskId, workspaceId: resolved.workspaceId, parentId: null };

    if (cursor) {
      const exists = await this.prisma.comment.findFirst({
        where: { ...baseWhere, id: cursor },
        select: { id: true },
      });
      if (!exists) {
        throw new BadRequestException('Invalid comments pagination cursor');
      }
    }

    const threads = await this.prisma.comment.findMany({
      where: baseWhere,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        author: { select: AUTHOR_SELECT },
        replies: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            author: { select: AUTHOR_SELECT },
          },
        },
      },
    });

    const hasMore = threads.length > take;
    const items = hasMore ? threads.slice(0, take) : threads;
    const nextCursor = hasMore ? items[items.length - 1]!.id : null;

    return { items, nextCursor };
  }

  async createForTarget(
    target: { documentId?: string; taskId?: string },
    actor: { id: string; name: string },
    dto: CreateCommentDto,
  ) {
    const body = sanitizeCommentBody(dto.body);
    const resolved = await this.resolveTargetContext(
      target,
      actor.id,
      WorkspacePermission.CONTENT_WRITE,
    );

    const mentionedIds = extractMentionedUserIds(body);

    const { created, notifications } = await this.prisma.$transaction(async (tx) => {
      let parentComment: { id: string; authorId: string; parentId: string | null } | null = null;
      if (dto.parentId) {
        parentComment = await tx.comment.findFirst({
          where: {
            id: dto.parentId,
            workspaceId: resolved.workspaceId,
            ...(target.documentId
              ? { documentId: target.documentId }
              : { taskId: target.taskId }),
          },
          select: { id: true, authorId: true, parentId: true },
        });
        if (!parentComment) {
          throw new BadRequestException(
            'Parent comment must belong to the same resource and workspace',
          );
        }
        if (parentComment.parentId !== null) {
          throw new BadRequestException('Replies cannot be nested deeper than one level');
        }
      }

      if (mentionedIds.length > 0) {
        const members = await tx.workspaceMember.findMany({
          where: {
            workspaceId: resolved.workspaceId,
            userId: { in: mentionedIds },
          },
          select: { userId: true },
        });
        const memberSet = new Set(members.map((m) => m.userId));
        for (const uid of mentionedIds) {
          if (!memberSet.has(uid)) {
            throw new BadRequestException(
              'Mentioned users must be active members of this workspace',
            );
          }
        }
      }

      const comment = await tx.comment.create({
        data: {
          workspaceId: resolved.workspaceId,
          documentId: target.documentId ?? null,
          taskId: target.taskId ?? null,
          authorId: actor.id,
          parentId: dto.parentId ?? null,
          body,
          mentionedUserIds: mentionedIds,
        },
        include: {
          author: { select: AUTHOR_SELECT },
          replies: {
            include: { author: { select: AUTHOR_SELECT } },
          },
        },
      });

      const createdNotifs: Array<PersistedNotificationRecord | null> = [];
      const entityType = target.documentId ? 'document' : 'task';
      const entityId = target.documentId ?? target.taskId!;

      const notifiedMentionSet = new Set<string>();
      for (const mentionedUserId of mentionedIds) {
        if (mentionedUserId === actor.id) continue;
        notifiedMentionSet.add(mentionedUserId);
        const rec = await this.notificationsService.createInTransaction(tx, {
          userId: mentionedUserId,
          workspaceId: resolved.workspaceId,
          actorId: actor.id,
          type: NotificationType.MENTION,
          title: `${actor.name} mentioned you`,
          message: `You were mentioned in a comment on "${resolved.title}"`,
          entityType,
          entityId,
          dedupeKey: `mention:${comment.id}:${mentionedUserId}`,
          metadata: {
            commentId: comment.id,
            boardId: resolved.boardId ?? null,
          },
        });
        createdNotifs.push(rec);
      }

      if (
        parentComment &&
        parentComment.authorId !== actor.id &&
        !notifiedMentionSet.has(parentComment.authorId)
      ) {
        const replyNotif = await this.notificationsService.createInTransaction(tx, {
          userId: parentComment.authorId,
          workspaceId: resolved.workspaceId,
          actorId: actor.id,
          type: NotificationType.COMMENT_REPLY,
          title: `${actor.name} replied to your comment`,
          message: `New reply on "${resolved.title}"`,
          entityType,
          entityId,
          dedupeKey: `reply:${comment.id}:${parentComment.authorId}`,
          metadata: {
            commentId: comment.id,
            parentId: parentComment.id,
            boardId: resolved.boardId ?? null,
          },
        });
        createdNotifs.push(replyNotif);
      }

      await this.activityService?.record(tx, {
        workspaceId: resolved.workspaceId,
        actorId: actor.id,
        action: dto.parentId ? 'comment.replied' : 'comment.created',
        entityType,
        entityId,
        metadata: { commentId: comment.id },
      });

      return { created: comment, notifications: createdNotifs };
    });

    this.notificationsService.emitCommitted(notifications);
    this.collabEvents?.emitCommentChanged({
      workspaceId: resolved.workspaceId,
      entityType: target.documentId ? 'document' : 'task',
      entityId: target.documentId ?? target.taskId!,
      commentId: created.id,
      action: 'created',
    });

    return created;
  }

  async updateComment(commentId: string, actor: { id: string; name: string }, dto: UpdateCommentDto) {
    const body = sanitizeCommentBody(dto.body);
    const existing = await this.loadAuthorizedComment(commentId, actor.id, WorkspacePermission.CONTENT_WRITE);

    if (existing.authorId !== actor.id) {
      throw new ForbiddenException('Only the comment author can edit this comment');
    }

    const nextMentions = extractMentionedUserIds(body);

    const { updated, notifications } = await this.prisma.$transaction(async (tx) => {
      if (nextMentions.length > 0) {
        const members = await tx.workspaceMember.findMany({
          where: {
            workspaceId: existing.workspaceId,
            userId: { in: nextMentions },
          },
          select: { userId: true },
        });
        const memberSet = new Set(members.map((m) => m.userId));
        for (const uid of nextMentions) {
          if (!memberSet.has(uid)) {
            throw new BadRequestException(
              'Mentioned users must be active members of this workspace',
            );
          }
        }
      }

      const prevSet = new Set(existing.mentionedUserIds);
      const newlyMentioned = nextMentions.filter((id) => !prevSet.has(id) && id !== actor.id);

      const saved = await tx.comment.update({
        where: { id: existing.id },
        data: {
          body,
          mentionedUserIds: nextMentions,
          editedAt: new Date(),
        },
        include: {
          author: { select: AUTHOR_SELECT },
          replies: { include: { author: { select: AUTHOR_SELECT } } },
        },
      });

      const entityType = existing.documentId ? 'document' : 'task';
      const entityId = (existing.documentId ?? existing.taskId)!;
      const createdNotifs: Array<PersistedNotificationRecord | null> = [];

      for (const uid of newlyMentioned) {
        const rec = await this.notificationsService.createInTransaction(tx, {
          userId: uid,
          workspaceId: existing.workspaceId,
          actorId: actor.id,
          type: NotificationType.MENTION,
          title: `${actor.name} mentioned you`,
          message: 'You were mentioned in an edited comment',
          entityType,
          entityId,
          dedupeKey: `mention:${existing.id}:${uid}`,
          metadata: { commentId: existing.id },
        });
        createdNotifs.push(rec);
      }

      return { updated: saved, notifications: createdNotifs };
    });

    this.notificationsService.emitCommitted(notifications);
    this.collabEvents?.emitCommentChanged({
      workspaceId: existing.workspaceId,
      entityType: existing.documentId ? 'document' : 'task',
      entityId: (existing.documentId ?? existing.taskId)!,
      commentId: existing.id,
      action: 'updated',
    });

    return updated;
  }

  async deleteComment(commentId: string, userId: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.loadAuthorizedComment(commentId, userId, WorkspacePermission.CONTENT_READ);

    const isAuthor = existing.authorId === userId;
    const isModerator =
      existing.callerRole === WorkspaceRole.OWNER ||
      existing.callerRole === WorkspaceRole.ADMIN;

    if (!isAuthor && !isModerator) {
      throw new ForbiddenException(
        'Only the comment author, workspace OWNER, or workspace ADMIN can delete comments',
      );
    }

    await this.prisma.comment.delete({ where: { id: existing.id } });

    this.collabEvents?.emitCommentChanged({
      workspaceId: existing.workspaceId,
      entityType: existing.documentId ? 'document' : 'task',
      entityId: (existing.documentId ?? existing.taskId)!,
      commentId: existing.id,
      action: 'deleted',
    });

    return { deleted: true, id: existing.id };
  }

  async setResolved(commentId: string, userId: string, resolved: boolean) {
    const existing = await this.loadAuthorizedComment(commentId, userId, WorkspacePermission.CONTENT_WRITE);

    if (existing.parentId !== null) {
      throw new BadRequestException('Only top-level comment threads can be resolved or reopened');
    }

    const updated = await this.prisma.comment.update({
      where: { id: existing.id },
      data: { resolvedAt: resolved ? new Date() : null },
      include: {
        author: { select: AUTHOR_SELECT },
        replies: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { author: { select: AUTHOR_SELECT } },
        },
      },
    });

    this.collabEvents?.emitCommentChanged({
      workspaceId: existing.workspaceId,
      entityType: existing.documentId ? 'document' : 'task',
      entityId: (existing.documentId ?? existing.taskId)!,
      commentId: existing.id,
      action: resolved ? 'resolved' : 'reopened',
    });

    return updated;
  }

  private async resolveTargetContext(
    target: { documentId?: string; taskId?: string },
    userId: string,
    permission: WorkspacePermission,
  ): Promise<{ workspaceId: string; title: string; boardId?: string }> {
    if (target.documentId) {
      const doc = await this.prisma.document.findUnique({
        where: { id: target.documentId },
        select: { id: true, workspaceId: true, title: true },
      });
      if (!doc) {
        throw new NotFoundException('Document not found');
      }
      await this.assertMembershipPermission(doc.workspaceId, userId, permission);
      return { workspaceId: doc.workspaceId, title: doc.title };
    }

    if (target.taskId) {
      const task = await this.prisma.task.findUnique({
        where: { id: target.taskId },
        select: { id: true, workspaceId: true, boardId: true, title: true },
      });
      if (!task) {
        throw new NotFoundException('Task not found');
      }
      await this.assertMembershipPermission(task.workspaceId, userId, permission);
      return { workspaceId: task.workspaceId, title: task.title, boardId: task.boardId };
    }

    throw new BadRequestException('Target resource id is required');
  }

  private async loadAuthorizedComment(
    commentId: string,
    userId: string,
    permission: WorkspacePermission,
  ) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        workspaceId: true,
        documentId: true,
        taskId: true,
        authorId: true,
        parentId: true,
        mentionedUserIds: true,
      },
    });

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    const callerRole = await this.assertMembershipPermission(
      comment.workspaceId,
      userId,
      permission,
    );

    return { ...comment, callerRole };
  }

  private async assertMembershipPermission(
    workspaceId: string,
    userId: string,
    permission: WorkspacePermission,
  ): Promise<WorkspaceRole> {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this workspace');
    }

    if (!hasPermissions(membership.role, [permission])) {
      throw new ForbiddenException('Insufficient permissions for this action');
    }

    return membership.role;
  }
}
