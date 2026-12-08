import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { InvitationStatus, WorkspaceRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { canInviteRole } from '../workspaces/permissions';
import type { CreateInvitationDto } from './dto/create-invitation.dto';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async createInvitation(
    workspaceId: string,
    actorId: string,
    actorRole: WorkspaceRole,
    dto: CreateInvitationDto,
  ) {
    if (!canInviteRole(actorRole, dto.role)) {
      throw new ForbiddenException(
        'You do not have permission to invite a member with this role',
      );
    }

    const email = dto.email.trim().toLowerCase();
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

    const invitation = await this.prisma.$transaction(async (tx) => {
      const existingMember = await tx.workspaceMember.findFirst({
        where: {
          workspaceId,
          user: { email },
        },
        select: { id: true },
      });

      if (existingMember) {
        throw new ConflictException('This user is already a member of the workspace');
      }

      // Revoke older pending invites for the same email in this workspace to prevent confusion.
      await tx.workspaceInvitation.updateMany({
        where: {
          workspaceId,
          email,
          status: InvitationStatus.PENDING,
        },
        data: {
          status: InvitationStatus.REVOKED,
        },
      });

      const created = await tx.workspaceInvitation.create({
        data: {
          workspaceId,
          invitedById: actorId,
          email,
          role: dto.role,
          tokenHash,
          status: InvitationStatus.PENDING,
          expiresAt,
        },
        select: {
          id: true,
          workspaceId: true,
          email: true,
          role: true,
          status: true,
          expiresAt: true,
          createdAt: true,
          invitedBy: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId,
          action: 'invitation.created',
          entityType: 'workspace_invitation',
          entityId: created.id,
          metadata: { email, role: dto.role },
        },
      });

      return created;
    });

    const frontendBase = this.configService
      .get<string>('CORS_ORIGIN', 'http://localhost:5173')
      .split(',')[0]
      .trim();

    return {
      ...invitation,
      token: rawToken,
      inviteUrl: `${frontendBase}/invitations/accept?token=${encodeURIComponent(rawToken)}`,
    };
  }

  async listPending(workspaceId: string) {
    const now = new Date();

    // Mark stale expired invitations before returning active pending list.
    await this.prisma.workspaceInvitation.updateMany({
      where: {
        workspaceId,
        status: InvitationStatus.PENDING,
        expiresAt: { lte: now },
      },
      data: {
        status: InvitationStatus.EXPIRED,
      },
    });

    return this.prisma.workspaceInvitation.findMany({
      where: {
        workspaceId,
        status: InvitationStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        workspaceId: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        invitedBy: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });
  }

  async revokeInvitation(
    workspaceId: string,
    invitationId: string,
    actorId: string,
  ): Promise<{ revoked: true; id: string }> {
    const existing = await this.prisma.workspaceInvitation.findFirst({
      where: { id: invitationId, workspaceId },
      select: { id: true, status: true },
    });

    if (!existing) {
      throw new NotFoundException('Invitation not found');
    }

    if (existing.status !== InvitationStatus.PENDING) {
      throw new BadRequestException(`Cannot revoke an invitation with status ${existing.status}`);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.workspaceInvitation.update({
        where: { id: invitationId },
        data: { status: InvitationStatus.REVOKED },
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId,
          action: 'invitation.revoked',
          entityType: 'workspace_invitation',
          entityId: invitationId,
        },
      });
    });

    return { revoked: true, id: invitationId };
  }

  async acceptInvitation(rawToken: string, user: AuthenticatedUser) {
    const tokenHash = this.hashToken(rawToken.trim());
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const invitation = await tx.workspaceInvitation.findUnique({
        where: { tokenHash },
        include: {
          workspace: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      });

      if (!invitation) {
        throw new NotFoundException('Invitation token is invalid');
      }

      if (invitation.status === InvitationStatus.ACCEPTED) {
        throw new ConflictException('Invitation has already been accepted');
      }

      if (invitation.status === InvitationStatus.REVOKED) {
        throw new BadRequestException('Invitation has been revoked');
      }

      if (
        invitation.status === InvitationStatus.EXPIRED ||
        invitation.expiresAt <= now
      ) {
        return {
          outcome: 'expired' as const,
          invitationId: invitation.id,
          wasPending: invitation.status === InvitationStatus.PENDING,
        };
      }

      if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
        throw new ForbiddenException(
          'This invitation was issued for a different email address',
        );
      }

      if (invitation.role === WorkspaceRole.OWNER) {
        throw new ForbiddenException('Invitations cannot grant workspace ownership');
      }

      const existingMembership = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: invitation.workspaceId,
            userId: user.id,
          },
        },
        select: { id: true },
      });

      if (existingMembership) {
        throw new ConflictException('You are already a member of this workspace');
      }

      const claimed = await tx.workspaceInvitation.updateMany({
        where: {
          id: invitation.id,
          status: InvitationStatus.PENDING,
        },
        data: {
          status: InvitationStatus.ACCEPTED,
          acceptedAt: now,
        },
      });

      if (claimed.count !== 1) {
        throw new ConflictException('Invitation is no longer available');
      }

      const membership = await tx.workspaceMember.create({
        data: {
          workspaceId: invitation.workspaceId,
          userId: user.id,
          role: invitation.role,
        },
      });

      await tx.activityLog.create({
        data: {
          workspaceId: invitation.workspaceId,
          actorId: user.id,
          action: 'invitation.accepted',
          entityType: 'workspace_member',
          entityId: membership.id,
          metadata: { role: invitation.role },
        },
      });

      return {
        outcome: 'accepted' as const,
        workspace: invitation.workspace,
        membership: {
          id: membership.id,
          role: membership.role,
          joinedAt: membership.joinedAt,
        },
      };
    });

    if (result.outcome === 'expired') {
      if (result.wasPending) {
        await this.prisma.workspaceInvitation.updateMany({
          where: { id: result.invitationId, status: InvitationStatus.PENDING },
          data: { status: InvitationStatus.EXPIRED },
        });
      }
      throw new BadRequestException('Invitation has expired');
    }

    return {
      workspace: result.workspace,
      membership: result.membership,
    };
  }

  hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
