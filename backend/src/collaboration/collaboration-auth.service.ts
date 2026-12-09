import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { SAFE_USER_SELECT, type JwtPayload } from '../auth/strategies/jwt.strategy';
import type { WorkspaceRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { hasPermissions, WorkspacePermission } from '../workspaces/permissions';

export interface SocketUserContext {
  user: AuthenticatedUser;
  expMs: number;
}

export interface DocumentJoinAuthResult {
  documentId: string;
  workspaceId: string;
  role: WorkspaceRole;
  isArchived: boolean;
  generation: number;
}

export interface BoardJoinAuthResult {
  boardId: string;
  workspaceId: string;
  role: WorkspaceRole;
  isArchived: boolean;
}

@Injectable()
export class CollaborationAuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  isOriginAllowed(originHeader: string | undefined): boolean {
    if (!originHeader) {
      return true;
    }
    const allowed = this.configService
      .get<string>('CORS_ORIGIN', 'http://localhost:5173')
      .split(',')
      .map((item) => item.trim());
    return allowed.includes(originHeader);
  }

  extractTokenFromSocket(socket: Socket): string | null {
    const authToken = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof authToken === 'string' && authToken.trim().length > 0) {
      return authToken.startsWith('Bearer ') ? authToken.slice(7).trim() : authToken.trim();
    }

    const authHeader = socket.handshake.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }

    return null;
  }

  async authenticateSocket(socket: Socket): Promise<SocketUserContext | null> {
    const token = this.extractTokenFromSocket(socket);
    if (!token) {
      return null;
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload & { exp?: number }>(token, {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });

      if (payload.type !== 'access' || !payload.sub || typeof payload.tv !== 'number') {
        return null;
      }

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          ...SAFE_USER_SELECT,
          tokenVersion: true,
        },
      });

      if (!user || user.tokenVersion !== payload.tv) {
        return null;
      }

      const { tokenVersion: _tokenVersion, ...safeUser } = user;

      return {
        user: safeUser,
        expMs: (payload.exp ?? Math.floor(Date.now() / 1000) + 900) * 1000,
      };
    } catch {
      return null;
    }
  }

  async authorizeDocumentJoin(
    documentId: string,
    userId: string,
  ): Promise<DocumentJoinAuthResult | null> {
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        workspaceId: true,
        isArchived: true,
        generation: true,
      },
    });

    if (!doc) {
      return null;
    }

    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: doc.workspaceId,
          userId,
        },
      },
      select: { role: true },
    });

    if (!membership || !hasPermissions(membership.role, [WorkspacePermission.CONTENT_READ])) {
      return null;
    }

    return {
      documentId: doc.id,
      workspaceId: doc.workspaceId,
      role: membership.role,
      isArchived: doc.isArchived,
      generation: doc.generation,
    };
  }

  async authorizeBoardJoin(
    boardId: string,
    userId: string,
  ): Promise<BoardJoinAuthResult | null> {
    const board = await this.prisma.board.findUnique({
      where: { id: boardId },
      select: {
        id: true,
        workspaceId: true,
        isArchived: true,
      },
    });

    if (!board) {
      return null;
    }

    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: board.workspaceId,
          userId,
        },
      },
      select: { role: true },
    });

    if (!membership || !hasPermissions(membership.role, [WorkspacePermission.WORKSPACE_READ])) {
      return null;
    }

    return {
      boardId: board.id,
      workspaceId: board.workspaceId,
      role: membership.role,
      isArchived: board.isArchived,
    };
  }

  async getLiveRole(workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId },
      },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  async getBatchCommitAuthState(
    _workspaceId: string,
    documentId: string,
    userIds: string[],
  ): Promise<{
    documentExists: boolean;
    isArchived: boolean;
    generation: number;
    rolesByUserId: Map<string, WorkspaceRole>;
  }> {
    const uniqueUserIds = Array.from(new Set(userIds));
    const rows = await this.prisma.$queryRaw<
      Array<{
        isArchived: boolean;
        generation: number;
        userId: string | null;
        role: WorkspaceRole | null;
      }>
    >`
      SELECT d.is_archived AS "isArchived",
             d.generation AS "generation",
             wm.user_id::text AS "userId",
             wm.role::text AS "role"
      FROM "documents" d
      LEFT JOIN "workspace_members" wm
        ON wm.workspace_id = d.workspace_id
       AND wm.user_id = ANY(${uniqueUserIds}::uuid[])
      WHERE d.id = ${documentId}::uuid
    `;

    if (rows.length === 0) {
      return {
        documentExists: false,
        isArchived: true,
        generation: 0,
        rolesByUserId: new Map<string, WorkspaceRole>(),
      };
    }

    const rolesByUserId = new Map<string, WorkspaceRole>();
    for (const row of rows) {
      if (row.userId && row.role) {
        rolesByUserId.set(row.userId, row.role);
      }
    }

    return {
      documentExists: true,
      isArchived: rows[0]!.isArchived,
      generation: rows[0]!.generation,
      rolesByUserId,
    };
  }
}
