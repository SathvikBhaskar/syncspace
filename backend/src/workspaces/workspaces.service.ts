import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import { NotificationType, WorkspaceRole } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateWorkspaceDto } from './dto/create-workspace.dto';
import type { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { canChangeMemberRole, canRemoveMember } from './permissions';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  async create(userId: string, dto: CreateWorkspaceDto) {
    const baseSlug = this.slugify(dto.name);
    const slug = await this.generateUniqueSlug(baseSlug);

    return this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: {
          name: dto.name.trim(),
          slug,
          description: dto.description?.trim() ?? null,
          ownerId: userId,
        },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId,
          role: WorkspaceRole.OWNER,
        },
      });

      await tx.activityLog.create({
        data: {
          workspaceId: workspace.id,
          actorId: userId,
          action: 'workspace.created',
          entityType: 'workspace',
          entityId: workspace.id,
          metadata: { name: workspace.name },
        },
      });

      return {
        ...workspace,
        myRole: WorkspaceRole.OWNER,
        memberCount: 1,
      };
    });
  }

  async findAllForUser(userId: string) {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      orderBy: { workspace: { updatedAt: 'desc' } },
      include: {
        workspace: {
          include: {
            _count: {
              select: { members: true },
            },
          },
        },
      },
    });

    return memberships.map((membership) => ({
      id: membership.workspace.id,
      name: membership.workspace.name,
      slug: membership.workspace.slug,
      description: membership.workspace.description,
      ownerId: membership.workspace.ownerId,
      createdAt: membership.workspace.createdAt,
      updatedAt: membership.workspace.updatedAt,
      myRole: membership.role,
      memberCount: membership.workspace._count.members,
    }));
  }

  async findOne(workspaceId: string, myRole: WorkspaceRole) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      include: {
        _count: {
          select: { members: true },
        },
      },
    });

    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }

    return {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      description: workspace.description,
      ownerId: workspace.ownerId,
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
      myRole,
      memberCount: workspace._count.members,
    };
  }

  async update(
    workspaceId: string,
    actorId: string,
    myRole: WorkspaceRole,
    dto: UpdateWorkspaceDto,
  ) {
    const data: { name?: string; description?: string | null } = {};
    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }
    if (dto.description !== undefined) {
      data.description = dto.description === null ? null : dto.description.trim();
    }

    if (Object.keys(data).length === 0) {
      return this.findOne(workspaceId, myRole);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.update({
        where: { id: workspaceId },
        data,
        include: {
          _count: {
            select: { members: true },
          },
        },
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId,
          action: 'workspace.updated',
          entityType: 'workspace',
          entityId: workspaceId,
          metadata: data,
        },
      });

      return workspace;
    });

    return {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      description: updated.description,
      ownerId: updated.ownerId,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      myRole,
      memberCount: updated._count.members,
    };
  }

  async remove(workspaceId: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });

    if (!existing) {
      throw new NotFoundException('Workspace not found');
    }

    await this.prisma.workspace.delete({
      where: { id: workspaceId },
    });

    return { deleted: true, id: workspaceId };
  }

  async listMembers(workspaceId: string) {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            avatarColor: true,
            avatarUrl: true,
          },
        },
      },
    });

    return members.map((member) => ({
      id: member.id,
      workspaceId: member.workspaceId,
      userId: member.userId,
      role: member.role,
      joinedAt: member.joinedAt,
      user: member.user,
    }));
  }

  async updateMemberRole(
    workspaceId: string,
    memberId: string,
    actorUserId: string,
    actorRole: WorkspaceRole,
    newRole: WorkspaceRole,
  ) {
    if (newRole === WorkspaceRole.OWNER) {
      throw new ForbiddenException(
        'Cannot assign OWNER via role update; use ownership transfer instead',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const target = await tx.workspaceMember.findFirst({
        where: { id: memberId, workspaceId },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
              avatarColor: true,
              avatarUrl: true,
            },
          },
        },
      });

      if (!target) {
        throw new NotFoundException('Workspace member not found');
      }

      if (target.userId === actorUserId) {
        throw new ForbiddenException('You cannot change your own workspace role');
      }

      if (!canChangeMemberRole(actorRole, target.role, newRole)) {
        throw new ForbiddenException(
          'You do not have permission to assign or modify this role',
        );
      }

      const updated = await tx.workspaceMember.update({
        where: { id: target.id },
        data: { role: newRole },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
              avatarColor: true,
              avatarUrl: true,
            },
          },
        },
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId: actorUserId,
          action: 'member.role_updated',
          entityType: 'workspace_member',
          entityId: updated.id,
          metadata: {
            targetUserId: updated.userId,
            previousRole: target.role,
            newRole,
          },
        },
      });

      const roleNotification = await this.notificationsService?.createInTransaction(tx, {
        userId: updated.userId,
        workspaceId,
        actorId: actorUserId,
        type: NotificationType.ROLE_CHANGED,
        title: 'Workspace role updated',
        message: `Your role was changed from ${target.role} to ${newRole}`,
        entityType: 'workspace',
        entityId: workspaceId,
        metadata: { previousRole: target.role, newRole },
      });

      const updatedMember = {
        id: updated.id,
        workspaceId: updated.workspaceId,
        userId: updated.userId,
        role: updated.role,
        joinedAt: updated.joinedAt,
        user: updated.user,
      };
      return { updatedMember, roleNotification };
    }).then(({ updatedMember, roleNotification }) => {
      this.collabEvents?.emitMemberRoleUpdated({
        workspaceId,
        userId: updatedMember.userId,
        role: updatedMember.role,
      });
      this.notificationsService?.emitCommitted([roleNotification]);
      return updatedMember;
    });
  }

  async removeMember(
    workspaceId: string,
    memberId: string,
    actorUserId: string,
    actorRole: WorkspaceRole,
  ): Promise<{ removed: true; id: string }> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const target = await tx.workspaceMember.findFirst({
        where: { id: memberId, workspaceId },
      });

      if (!target) {
        throw new NotFoundException('Workspace member not found');
      }

      if (!canRemoveMember(actorRole, actorUserId, target.role, target.userId)) {
        if (target.role === WorkspaceRole.OWNER) {
          throw new ForbiddenException(
            'Cannot remove the workspace owner; transfer ownership first',
          );
        }
        throw new ForbiddenException('Insufficient permissions to remove this member');
      }

      await tx.workspaceMember.delete({
        where: { id: target.id },
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId: actorUserId,
          action:
            target.userId === actorUserId ? 'member.left' : 'member.removed',
          entityType: 'workspace_member',
          entityId: target.id,
          metadata: { targetUserId: target.userId, role: target.role },
        },
      });

      return { removed: true as const, id: target.id, targetUserId: target.userId };
    });

    this.collabEvents?.emitMemberRemoved({
      workspaceId,
      userId: outcome.targetUserId,
    });

    return { removed: outcome.removed, id: outcome.id };
  }

  async transferOwnership(
    workspaceId: string,
    currentOwnerId: string,
    newOwnerUserId: string,
  ) {
    if (currentOwnerId === newOwnerUserId) {
      throw new BadRequestException('You are already the workspace owner');
    }

    return this.prisma.$transaction(async (tx) => {
      const targetMembership = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId, userId: newOwnerUserId },
        },
      });

      if (!targetMembership) {
        throw new NotFoundException('Target user is not a member of this workspace');
      }

      // Atomic conditional update acquires row lock on workspaces and prevents
      // concurrent transfers under READ COMMITTED from creating multiple OWNERs.
      const claimedWorkspace = await tx.workspace.updateMany({
        where: { id: workspaceId, ownerId: currentOwnerId },
        data: { ownerId: newOwnerUserId },
      });

      if (claimedWorkspace.count !== 1) {
        throw new ForbiddenException('Only the current workspace owner can transfer ownership');
      }

      const demoted = await tx.workspaceMember.updateMany({
        where: {
          workspaceId,
          userId: currentOwnerId,
          role: WorkspaceRole.OWNER,
        },
        data: { role: WorkspaceRole.ADMIN },
      });

      if (demoted.count !== 1) {
        throw new ForbiddenException('Only the current workspace owner can transfer ownership');
      }

      await tx.workspaceMember.update({
        where: { id: targetMembership.id },
        data: { role: WorkspaceRole.OWNER },
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId: currentOwnerId,
          action: 'workspace.ownership_transferred',
          entityType: 'workspace',
          entityId: workspaceId,
          metadata: {
            previousOwnerId: currentOwnerId,
            newOwnerUserId,
          },
        },
      });

      return {
        workspaceId,
        previousOwnerId: currentOwnerId,
        newOwnerUserId,
      };
    }).then((result) => {
      this.collabEvents?.emitMemberRoleUpdated({
        workspaceId,
        userId: currentOwnerId,
        role: WorkspaceRole.ADMIN,
      });
      this.collabEvents?.emitMemberRoleUpdated({
        workspaceId,
        userId: newOwnerUserId,
        role: WorkspaceRole.OWNER,
      });
      return result;
    });
  }

  private slugify(input: string): string {
    const cleaned = input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return cleaned.length > 0 ? cleaned.slice(0, 48) : 'workspace';
  }

  private async generateUniqueSlug(baseSlug: string): Promise<string> {
    const existing = await this.prisma.workspace.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    if (!existing) {
      return baseSlug;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = `${baseSlug}-${randomBytes(3).toString('hex')}`;
      const taken = await this.prisma.workspace.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      if (!taken) {
        return candidate;
      }
    }

    return `${baseSlug}-${Date.now().toString(36)}`;
  }
}
