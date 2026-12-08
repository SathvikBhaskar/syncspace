import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActivityService } from '../activity/activity.service';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import {
  NotificationType,
  Prisma,
  TaskPriority,
  type WorkspaceRole,
} from '../generated/prisma/client';
import {
  NotificationsService,
  type PersistedNotificationRecord,
} from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { hasPermissions, WorkspacePermission } from '../workspaces/permissions';
import type { CreateColumnDto, ReorderColumnsDto, UpdateColumnDto } from './dto/column.dto';
import type { CreateBoardDto } from './dto/create-board.dto';
import type { CreateTaskDto, MoveTaskDto, UpdateTaskDto } from './dto/task.dto';
import type { UpdateBoardDto } from './dto/update-board.dto';

export const POSITION_STEP = 1024;

export const DEFAULT_BOARD_COLUMNS = [
  'Backlog',
  'To Do',
  'In Progress',
  'In Review',
  'Done',
];

const TASK_INCLUDE = {
  assignee: {
    select: {
      id: true,
      name: true,
      email: true,
      avatarColor: true,
      avatarUrl: true,
    },
  },
  createdBy: {
    select: {
      id: true,
      name: true,
      avatarColor: true,
    },
  },
  _count: {
    select: { comments: true },
  },
} as const;

export function computeInsertedPosition(
  siblingPositions: number[],
  targetIndex: number,
): { position: number | null; needsRebalance: boolean } {
  const clampedIndex = Math.max(0, Math.min(targetIndex, siblingPositions.length));
  if (siblingPositions.length === 0) {
    return { position: POSITION_STEP, needsRebalance: false };
  }
  if (clampedIndex === 0) {
    const first = siblingPositions[0]!;
    if (first > POSITION_STEP) {
      return { position: first - POSITION_STEP, needsRebalance: false };
    }
    if (first > 1) {
      return { position: Math.floor(first / 2), needsRebalance: false };
    }
    return { position: null, needsRebalance: true };
  }
  if (clampedIndex === siblingPositions.length) {
    const last = siblingPositions[siblingPositions.length - 1]!;
    if (last > 2_000_000_000) {
      return { position: null, needsRebalance: true };
    }
    return { position: last + POSITION_STEP, needsRebalance: false };
  }

  const prev = siblingPositions[clampedIndex - 1]!;
  const next = siblingPositions[clampedIndex]!;
  const gap = next - prev;
  if (gap <= 1) {
    return { position: null, needsRebalance: true };
  }
  return { position: prev + Math.floor(gap / 2), needsRebalance: false };
}

@Injectable()
export class BoardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly activityService?: ActivityService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
  ) {}

  async createBoard(workspaceId: string, userId: string, dto: CreateBoardDto) {
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Board name cannot be empty');
    }

    const columnNames =
      dto.columns && dto.columns.length > 0
        ? dto.columns.map((c) => c.trim()).filter(Boolean)
        : DEFAULT_BOARD_COLUMNS;

    if (columnNames.length === 0) {
      throw new BadRequestException('At least one board column is required');
    }

    return this.prisma.$transaction(async (tx) => {
      const board = await tx.board.create({
        data: {
          workspaceId,
          createdById: userId,
          name,
          description: dto.description?.trim() || null,
        },
      });

      const columns = await Promise.all(
        columnNames.map((colName, idx) =>
          tx.boardColumn.create({
            data: {
              boardId: board.id,
              name: colName,
              position: (idx + 1) * POSITION_STEP,
            },
          }),
        ),
      );

      await this.activityService?.record(tx, {
        workspaceId,
        actorId: userId,
        action: 'board.created',
        entityType: 'board',
        entityId: board.id,
        metadata: { name: board.name },
      });

      return { ...board, columns };
    });
  }

  async listBoards(workspaceId: string, includeArchived = false) {
    return this.prisma.board.findMany({
      where: {
        workspaceId,
        ...(includeArchived ? {} : { isArchived: false }),
      },
      orderBy: [{ isArchived: 'asc' }, { updatedAt: 'desc' }],
      include: {
        columns: {
          where: { isArchived: false },
          orderBy: { position: 'asc' },
          select: { id: true, name: true, position: true },
        },
        _count: {
          select: {
            tasks: {
              where: { isArchived: false },
            },
          },
        },
      },
    });
  }

  async getBoardDetail(boardId: string, userId: string) {
    const { board, role } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.WORKSPACE_READ,
    );

    const [columns, tasks] = await Promise.all([
      this.prisma.boardColumn.findMany({
        where: { boardId: board.id, isArchived: false },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.task.findMany({
        where: { boardId: board.id, isArchived: false },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        include: TASK_INCLUDE,
      }),
    ]);

    return {
      ...board,
      myRole: role,
      columns,
      tasks,
    };
  }

  async updateBoard(boardId: string, userId: string, dto: UpdateBoardDto) {
    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    const data: Prisma.BoardUpdateInput = {};
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      if (!trimmed) throw new BadRequestException('Board name cannot be empty');
      data.name = trimmed;
    }
    if (dto.description !== undefined) {
      data.description = dto.description ? dto.description.trim() : null;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.board.update({
        where: { id: board.id },
        data,
      });

      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: userId,
        action: 'board.updated',
        entityType: 'board',
        entityId: board.id,
        metadata: { name: next.name },
      });

      return next;
    });

    this.emitBoardEvent(board.workspaceId, board.id, 'board.updated', userId, {
      board: updated,
    });

    return updated;
  }

  async archiveBoard(boardId: string, userId: string, archive: boolean) {
    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.board.update({
        where: { id: board.id },
        data: {
          isArchived: archive,
          archivedAt: archive ? new Date() : null,
        },
      });

      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: userId,
        action: archive ? 'board.archived' : 'board.restored',
        entityType: 'board',
        entityId: board.id,
        metadata: { name: next.name },
      });

      return next;
    });

    this.emitBoardEvent(
      board.workspaceId,
      board.id,
      archive ? 'board.archived' : 'board.restored',
      userId,
      { board: updated },
    );

    return updated;
  }

  async deleteBoard(boardId: string, userId: string): Promise<{ deleted: true; id: string }> {
    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.WORKSPACE_UPDATE,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.board.delete({ where: { id: board.id } });
      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: userId,
        action: 'board.deleted',
        entityType: 'board',
        entityId: board.id,
        metadata: { name: board.name },
      });
    });

    this.emitBoardEvent(board.workspaceId, board.id, 'board.deleted', userId, {
      boardId: board.id,
    });

    return { deleted: true, id: board.id };
  }

  async createColumn(boardId: string, userId: string, dto: CreateColumnDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Column name cannot be empty');

    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );
    if (board.isArchived) {
      throw new BadRequestException('Cannot add columns to an archived board');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const last = await tx.boardColumn.findFirst({
        where: { boardId: board.id, isArchived: false },
        orderBy: { position: 'desc' },
        select: { position: true },
      });

      const col = await tx.boardColumn.create({
        data: {
          boardId: board.id,
          name,
          position: (last?.position ?? 0) + POSITION_STEP,
        },
      });

      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: userId,
        action: 'column.created',
        entityType: 'board_column',
        entityId: col.id,
        metadata: { boardId: board.id, name: col.name },
      });

      return col;
    });

    this.emitBoardEvent(board.workspaceId, board.id, 'column.created', userId, {
      column: created,
    });

    return created;
  }

  async updateColumn(
    boardId: string,
    columnId: string,
    userId: string,
    dto: UpdateColumnDto,
  ) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Column name cannot be empty');

    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const col = await tx.boardColumn.findFirst({
        where: { id: columnId, boardId: board.id },
      });
      if (!col) throw new NotFoundException('Board column not found');

      const next = await tx.boardColumn.update({
        where: { id: col.id },
        data: { name },
      });

      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: userId,
        action: 'column.updated',
        entityType: 'board_column',
        entityId: col.id,
        metadata: { boardId: board.id, name: next.name },
      });

      return next;
    });

    this.emitBoardEvent(board.workspaceId, board.id, 'column.updated', userId, {
      column: updated,
    });

    return updated;
  }

  async reorderColumns(boardId: string, userId: string, dto: ReorderColumnsDto) {
    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    const uniqueIds = Array.from(new Set(dto.columnIds));
    if (uniqueIds.length !== dto.columnIds.length) {
      throw new BadRequestException('Duplicate column IDs in reorder payload');
    }

    const columns = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "boards" WHERE id = ${board.id}::uuid FOR UPDATE`;

      const existing = await tx.boardColumn.findMany({
        where: { boardId: board.id, isArchived: false },
        select: { id: true },
      });
      const existingSet = new Set(existing.map((c) => c.id));
      if (existing.length !== uniqueIds.length || !uniqueIds.every((id) => existingSet.has(id))) {
        throw new BadRequestException(
          'columnIds must match every active column on this board',
        );
      }

      const updatedCols = await Promise.all(
        uniqueIds.map((id, idx) =>
          tx.boardColumn.update({
            where: { id },
            data: { position: (idx + 1) * POSITION_STEP },
          }),
        ),
      );

      return updatedCols;
    });

    this.emitBoardEvent(board.workspaceId, board.id, 'column.reordered', userId, {
      columns,
    });

    return columns;
  }

  async deleteColumn(
    boardId: string,
    columnId: string,
    userId: string,
    moveToColumnId?: string,
  ): Promise<{ deleted: true; id: string; movedTaskCount: number }> {
    const { board } = await this.authorizeBoardAccess(
      boardId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    const result = await this.prisma.$transaction(async (tx) => {
      const lockIds = moveToColumnId
        ? Array.from(new Set([columnId, moveToColumnId])).sort()
        : [columnId];
      await tx.$queryRaw`
        SELECT id FROM "board_columns"
        WHERE id IN (${Prisma.join(lockIds.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id ASC
        FOR UPDATE
      `;

      const col = await tx.boardColumn.findFirst({
        where: { id: columnId, boardId: board.id },
      });
      if (!col) throw new NotFoundException('Board column not found');

      const tasksInCol = await tx.task.findMany({
        where: { columnId: col.id },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });

      if (tasksInCol.length > 0) {
        if (!moveToColumnId || moveToColumnId === columnId) {
          throw new BadRequestException(
            'Column contains tasks; provide a different moveToColumnId on the same board',
          );
        }

        const dest = await tx.boardColumn.findFirst({
          where: { id: moveToColumnId, boardId: board.id, isArchived: false },
          select: { id: true },
        });
        if (!dest) {
          throw new BadRequestException(
            'Destination column must belong to the same board and remain active',
          );
        }

        const destLast = await tx.task.findFirst({
          where: { columnId: dest.id },
          orderBy: { position: 'desc' },
          select: { position: true },
        });
        let cursorPos = destLast?.position ?? 0;

        for (const t of tasksInCol) {
          cursorPos += POSITION_STEP;
          await tx.task.update({
            where: { id: t.id },
            data: {
              columnId: dest.id,
              position: cursorPos,
              version: { increment: 1 },
            },
          });
        }
      }

      await tx.boardColumn.delete({ where: { id: col.id } });

      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: userId,
        action: 'column.deleted',
        entityType: 'board_column',
        entityId: col.id,
        metadata: {
          boardId: board.id,
          name: col.name,
          movedTaskCount: tasksInCol.length,
          moveToColumnId: moveToColumnId ?? null,
        },
      });

      return { deleted: true as const, id: col.id, movedTaskCount: tasksInCol.length };
    });

    this.emitBoardEvent(board.workspaceId, board.id, 'column.deleted', userId, {
      columnId: result.id,
      moveToColumnId: moveToColumnId ?? null,
    });

    return result;
  }

  async createTask(
    boardId: string,
    actor: { id: string; name: string },
    dto: CreateTaskDto,
  ) {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Task title cannot be empty');

    const { board } = await this.authorizeBoardAccess(
      boardId,
      actor.id,
      WorkspacePermission.CONTENT_WRITE,
    );
    if (board.isArchived) {
      throw new BadRequestException('Cannot create tasks on an archived board');
    }

    const normalizedLabels = (dto.labels ?? [])
      .map((l) => l.trim())
      .filter(Boolean);

    const { created, notifications } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "board_columns" WHERE id = ${dto.columnId}::uuid FOR UPDATE`;

      const column = await tx.boardColumn.findFirst({
        where: { id: dto.columnId, boardId: board.id, isArchived: false },
        select: { id: true, name: true },
      });
      if (!column) {
        throw new BadRequestException('Target column does not belong to this board');
      }

      if (dto.assigneeId) {
        const assigneeMember = await tx.workspaceMember.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId: board.workspaceId,
              userId: dto.assigneeId,
            },
          },
          select: { id: true },
        });
        if (!assigneeMember) {
          throw new BadRequestException('Assignee must be a member of this workspace');
        }
      }

      const lastTask = await tx.task.findFirst({
        where: { columnId: column.id, isArchived: false },
        orderBy: { position: 'desc' },
        select: { position: true },
      });

      const task = await tx.task.create({
        data: {
          workspaceId: board.workspaceId,
          boardId: board.id,
          columnId: column.id,
          title,
          description: dto.description?.trim() || null,
          priority: dto.priority ?? TaskPriority.MEDIUM,
          labels: normalizedLabels,
          position: (lastTask?.position ?? 0) + POSITION_STEP,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          assigneeId: dto.assigneeId ?? null,
          createdById: actor.id,
        },
        include: TASK_INCLUDE,
      });

      const createdNotifs: Array<PersistedNotificationRecord | null> = [];
      if (task.assigneeId && task.assigneeId !== actor.id) {
        const n = await this.notificationsService.createInTransaction(tx, {
          userId: task.assigneeId,
          workspaceId: board.workspaceId,
          actorId: actor.id,
          type: NotificationType.TASK_ASSIGNED,
          title: `${actor.name} assigned you a task`,
          message: `You were assigned "${task.title}" on ${board.name}`,
          entityType: 'task',
          entityId: task.id,
          metadata: { boardId: board.id },
        });
        createdNotifs.push(n);
      }

      await this.activityService?.record(tx, {
        workspaceId: board.workspaceId,
        actorId: actor.id,
        action: 'task.created',
        entityType: 'task',
        entityId: task.id,
        metadata: { boardId: board.id, columnId: column.id, title: task.title },
      });

      return { created: task, notifications: createdNotifs };
    });

    this.notificationsService.emitCommitted(notifications);
    this.emitBoardEvent(board.workspaceId, board.id, 'task.created', actor.id, {
      task: created,
    });

    return created;
  }

  async updateTask(
    taskId: string,
    actor: { id: string; name: string },
    dto: UpdateTaskDto,
  ) {
    const existing = await this.authorizeTaskAccess(
      taskId,
      actor.id,
      WorkspacePermission.CONTENT_WRITE,
    );

    const { updated, notifications } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "tasks" WHERE id = ${existing.id}::uuid FOR UPDATE`;

      const fresh = await tx.task.findUnique({
        where: { id: existing.id },
        include: TASK_INCLUDE,
      });
      if (!fresh) throw new NotFoundException('Task not found');

      if (dto.expectedVersion !== undefined && fresh.version !== dto.expectedVersion) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'Task was modified concurrently; sync the latest board state',
          latestTask: fresh,
        });
      }

      if (dto.assigneeId !== undefined && dto.assigneeId !== null) {
        const assigneeMember = await tx.workspaceMember.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId: fresh.workspaceId,
              userId: dto.assigneeId,
            },
          },
          select: { id: true },
        });
        if (!assigneeMember) {
          throw new BadRequestException('Assignee must be a member of this workspace');
        }
      }

      const data: Prisma.TaskUpdateInput = {
        version: { increment: 1 },
      };

      if (dto.title !== undefined) {
        const trimmed = dto.title.trim();
        if (!trimmed) throw new BadRequestException('Task title cannot be empty');
        data.title = trimmed;
      }
      if (dto.description !== undefined) {
        data.description = dto.description ? dto.description.trim() : null;
      }
      if (dto.priority !== undefined) {
        data.priority = dto.priority;
      }
      if (dto.labels !== undefined) {
        data.labels = dto.labels.map((l) => l.trim()).filter(Boolean);
      }
      if (dto.assigneeId !== undefined) {
        data.assignee = dto.assigneeId
          ? { connect: { id: dto.assigneeId } }
          : { disconnect: true };
      }
      if (dto.dueDate !== undefined) {
        data.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
      }
      if (dto.completed !== undefined) {
        data.completedAt = dto.completed ? new Date() : null;
      }

      const saved = await tx.task.update({
        where: { id: fresh.id },
        data,
        include: TASK_INCLUDE,
      });

      const createdNotifs: Array<PersistedNotificationRecord | null> = [];
      if (
        dto.assigneeId &&
        dto.assigneeId !== fresh.assigneeId &&
        dto.assigneeId !== actor.id
      ) {
        const n = await this.notificationsService.createInTransaction(tx, {
          userId: dto.assigneeId,
          workspaceId: fresh.workspaceId,
          actorId: actor.id,
          type: NotificationType.TASK_ASSIGNED,
          title: `${actor.name} assigned you a task`,
          message: `You were assigned "${saved.title}"`,
          entityType: 'task',
          entityId: saved.id,
          metadata: { boardId: saved.boardId },
        });
        createdNotifs.push(n);
      } else if (
        dto.completed !== undefined &&
        saved.assigneeId &&
        saved.assigneeId !== actor.id
      ) {
        const n = await this.notificationsService.createInTransaction(tx, {
          userId: saved.assigneeId,
          workspaceId: fresh.workspaceId,
          actorId: actor.id,
          type: NotificationType.TASK_UPDATED,
          title: dto.completed ? 'Task marked complete' : 'Task reopened',
          message: `${actor.name} updated "${saved.title}"`,
          entityType: 'task',
          entityId: saved.id,
          metadata: { boardId: saved.boardId },
        });
        createdNotifs.push(n);
      }

      await this.activityService?.record(tx, {
        workspaceId: fresh.workspaceId,
        actorId: actor.id,
        action:
          dto.completed === true
            ? 'task.completed'
            : dto.assigneeId !== undefined && dto.assigneeId !== fresh.assigneeId
              ? 'task.assigned'
              : 'task.updated',
        entityType: 'task',
        entityId: saved.id,
        metadata: { boardId: saved.boardId, title: saved.title },
      });

      return { updated: saved, notifications: createdNotifs };
    });

    this.notificationsService.emitCommitted(notifications);
    this.emitBoardEvent(updated.workspaceId, updated.boardId, 'task.updated', actor.id, {
      task: updated,
    });

    return updated;
  }

  async moveTask(taskId: string, userId: string, dto: MoveTaskDto) {
    const initialTask = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, boardId: true, columnId: true },
    });
    if (!initialTask) {
      throw new NotFoundException('Task not found');
    }

    const moved = await this.prisma.$transaction(async (tx) => {
      // Lock involved column rows deterministically (sorted by UUID) to serialize
      // concurrent moves without risking cross-column AB/BA deadlocks.
      const lockColumnIds = Array.from(
        new Set([initialTask.columnId, dto.targetColumnId]),
      ).sort();

      const lockedColumns = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "board_columns"
        WHERE id IN (${Prisma.join(lockColumnIds.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id ASC
        FOR UPDATE
      `;

      // Revalidate live PostgreSQL membership inside the locked transaction so mid-flight
      // role downgrades to VIEWER or removals block immediately.
      const liveMember = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: initialTask.workspaceId,
            userId,
          },
        },
        select: { role: true },
      });
      if (!liveMember) {
        throw new ForbiddenException('You do not have access to this workspace');
      }
      if (!hasPermissions(liveMember.role, [WorkspacePermission.CONTENT_WRITE])) {
        throw new ForbiddenException('Read-only members cannot move tasks');
      }

      const freshTask = await tx.task.findUnique({
        where: { id: initialTask.id },
        include: TASK_INCLUDE,
      });
      if (!freshTask || freshTask.isArchived) {
        throw new NotFoundException('Task is no longer active');
      }

      if (freshTask.columnId !== initialTask.columnId) {
        // Another concurrent move already shifted the task to another source column;
        // acquire that column lock if needed or fail fast via version check / lock.
        await tx.$queryRaw`
          SELECT id FROM "board_columns" WHERE id = ${freshTask.columnId}::uuid FOR UPDATE
        `;
      }

      if (dto.expectedVersion !== undefined && freshTask.version !== dto.expectedVersion) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'Task was moved concurrently; sync latest board state',
          latestTask: freshTask,
        });
      }

      const lockedSet = new Set(lockedColumns.map((c) => c.id));
      const destColumn = await tx.boardColumn.findFirst({
        where: {
          id: dto.targetColumnId,
          boardId: freshTask.boardId,
          isArchived: false,
        },
        select: { id: true, name: true },
      });

      if (!destColumn || !lockedSet.has(destColumn.id)) {
        throw new BadRequestException(
          'Destination column must be active on the same board',
        );
      }

      const siblings = await tx.task.findMany({
        where: {
          columnId: destColumn.id,
          isArchived: false,
          id: { not: freshTask.id },
        },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { id: true, position: true },
      });

      const placement = computeInsertedPosition(
        siblings.map((s) => s.position),
        dto.targetIndex,
      );

      let nextPosition = placement.position;
      if (placement.needsRebalance || nextPosition === null) {
        const clamped = Math.max(0, Math.min(dto.targetIndex, siblings.length));
        const reorderedIds = siblings.map((s) => s.id);
        reorderedIds.splice(clamped, 0, freshTask.id);

        for (let idx = 0; idx < reorderedIds.length; idx += 1) {
          const itemId = reorderedIds[idx]!;
          const pos = (idx + 1) * POSITION_STEP;
          if (itemId === freshTask.id) {
            nextPosition = pos;
          } else {
            await tx.task.update({
              where: { id: itemId },
              data: { position: pos },
            });
          }
        }
      }

      const saved = await tx.task.update({
        where: { id: freshTask.id },
        data: {
          columnId: destColumn.id,
          position: nextPosition!,
          version: { increment: 1 },
        },
        include: TASK_INCLUDE,
      });

      await this.activityService?.record(tx, {
        workspaceId: saved.workspaceId,
        actorId: userId,
        action: 'task.moved',
        entityType: 'task',
        entityId: saved.id,
        metadata: {
          boardId: saved.boardId,
          fromColumnId: freshTask.columnId,
          toColumnId: destColumn.id,
          title: saved.title,
        },
      });

      return saved;
    });

    this.emitBoardEvent(moved.workspaceId, moved.boardId, 'task.moved', userId, {
      task: moved,
    });

    return moved;
  }

  async archiveTask(taskId: string, userId: string, archive: boolean) {
    const task = await this.authorizeTaskAccess(
      taskId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.task.update({
        where: { id: task.id },
        data: {
          isArchived: archive,
          archivedAt: archive ? new Date() : null,
          version: { increment: 1 },
        },
        include: TASK_INCLUDE,
      });

      await this.activityService?.record(tx, {
        workspaceId: saved.workspaceId,
        actorId: userId,
        action: archive ? 'task.archived' : 'task.restored',
        entityType: 'task',
        entityId: saved.id,
        metadata: { boardId: saved.boardId, title: saved.title },
      });

      return saved;
    });

    this.emitBoardEvent(
      updated.workspaceId,
      updated.boardId,
      archive ? 'task.archived' : 'task.restored',
      userId,
      { task: updated },
    );

    return updated;
  }

  async deleteTask(taskId: string, userId: string): Promise<{ deleted: true; id: string }> {
    const task = await this.authorizeTaskAccess(
      taskId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.task.delete({ where: { id: task.id } });
      await this.activityService?.record(tx, {
        workspaceId: task.workspaceId,
        actorId: userId,
        action: 'task.deleted',
        entityType: 'task',
        entityId: task.id,
        metadata: { boardId: task.boardId, title: task.title },
      });
    });

    this.emitBoardEvent(task.workspaceId, task.boardId, 'task.deleted', userId, {
      taskId: task.id,
      boardId: task.boardId,
    });

    return { deleted: true, id: task.id };
  }

  async getMyTasks(workspaceId: string, userId: string) {
    return this.prisma.task.findMany({
      where: {
        workspaceId,
        assigneeId: userId,
        isArchived: false,
        board: { isArchived: false },
        column: { isArchived: false },
      },
      orderBy: [
        { completedAt: 'asc' },
        { dueDate: 'asc' },
        { updatedAt: 'desc' },
      ],
      include: {
        ...TASK_INCLUDE,
        board: { select: { id: true, name: true } },
        column: { select: { id: true, name: true } },
      },
    });
  }

  async getWorkspaceDashboard(workspaceId: string, userId: string) {
    const now = new Date();
    const [
      recentDocuments,
      recentBoards,
      assignedTasks,
      upcomingDeadlines,
      openTaskCount,
      completedTaskCount,
      overdueTaskCount,
      recentActivity,
      unreadNotificationsCount,
    ] = await Promise.all([
      this.prisma.document.findMany({
        where: { workspaceId, isArchived: false },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { id: true, title: true, updatedAt: true, generation: true },
      }),
      this.prisma.board.findMany({
        where: { workspaceId, isArchived: false },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          name: true,
          description: true,
          updatedAt: true,
          _count: { select: { tasks: { where: { isArchived: false } } } },
        },
      }),
      this.prisma.task.findMany({
        where: {
          workspaceId,
          assigneeId: userId,
          isArchived: false,
          completedAt: null,
          board: { isArchived: false },
        },
        orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }],
        take: 8,
        include: {
          board: { select: { id: true, name: true } },
          column: { select: { id: true, name: true } },
        },
      }),
      this.prisma.task.findMany({
        where: {
          workspaceId,
          isArchived: false,
          completedAt: null,
          dueDate: { not: null },
          board: { isArchived: false },
        },
        orderBy: { dueDate: 'asc' },
        take: 6,
        include: {
          board: { select: { id: true, name: true } },
          assignee: { select: { id: true, name: true, avatarColor: true } },
        },
      }),
      this.prisma.task.count({
        where: {
          workspaceId,
          isArchived: false,
          completedAt: null,
          board: { isArchived: false },
        },
      }),
      this.prisma.task.count({
        where: {
          workspaceId,
          isArchived: false,
          completedAt: { not: null },
          board: { isArchived: false },
        },
      }),
      this.prisma.task.count({
        where: {
          workspaceId,
          isArchived: false,
          completedAt: null,
          dueDate: { lt: now },
          board: { isArchived: false },
        },
      }),
      this.prisma.activityLog.findMany({
        where: { workspaceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 8,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          metadata: true,
          createdAt: true,
          actor: { select: { id: true, name: true, avatarColor: true } },
        },
      }),
      this.prisma.notification.count({
        where: { userId, workspaceId, readAt: null },
      }),
    ]);

    return {
      recentDocuments,
      recentBoards,
      assignedTasks,
      upcomingDeadlines,
      taskStats: {
        open: openTaskCount,
        completed: completedTaskCount,
        overdue: overdueTaskCount,
        assignedToMeOpen: assignedTasks.length,
      },
      recentActivity,
      unreadNotificationsCount,
    };
  }

  async authorizeBoardAccess(
    boardId: string,
    userId: string,
    permission: WorkspacePermission,
  ) {
    const board = await this.prisma.board.findUnique({
      where: { id: boardId },
    });
    if (!board) {
      throw new NotFoundException('Board not found');
    }

    const role = await this.assertWorkspacePermission(board.workspaceId, userId, permission);
    return { board, role };
  }

  private async authorizeTaskAccess(
    taskId: string,
    userId: string,
    permission: WorkspacePermission,
  ) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
    });
    if (!task) {
      throw new NotFoundException('Task not found');
    }

    await this.assertWorkspacePermission(task.workspaceId, userId, permission);
    return task;
  }

  private async assertWorkspacePermission(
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

  private emitBoardEvent(
    workspaceId: string,
    boardId: string,
    type:
      | 'board.updated'
      | 'board.archived'
      | 'board.restored'
      | 'board.deleted'
      | 'column.created'
      | 'column.updated'
      | 'column.reordered'
      | 'column.deleted'
      | 'task.created'
      | 'task.updated'
      | 'task.moved'
      | 'task.archived'
      | 'task.restored'
      | 'task.deleted',
    actorId: string,
    payload: Record<string, unknown>,
  ): void {
    this.collabEvents?.emitBoardChanged({
      eventId: randomUUID(),
      workspaceId,
      boardId,
      type,
      actorId,
      payload,
    });
  }
}
