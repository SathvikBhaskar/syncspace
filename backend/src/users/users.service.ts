import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { SAFE_USER_SELECT } from '../auth/strategies/jwt.strategy';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ChangePasswordDto } from './dto/change-password.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
  ) {}

  async getMe(userId: string): Promise<AuthenticatedUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: SAFE_USER_SELECT,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<AuthenticatedUser> {
    const data: { name?: string; avatarColor?: string; avatarUrl?: string | null } = {};

    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }
    if (dto.avatarColor !== undefined) {
      data.avatarColor = dto.avatarColor.toLowerCase();
    }
    if (dto.avatarUrl !== undefined) {
      data.avatarUrl = dto.avatarUrl === null ? null : dto.avatarUrl.trim();
    }

    if (Object.keys(data).length === 0) {
      return this.getMe(userId);
    }

    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: SAFE_USER_SELECT,
    });
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<{ revokedSessions: number }> {
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must differ from current password');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const valid = await this.authService.verifyPassword(
      user.passwordHash,
      dto.currentPassword,
    );
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const newHash = await this.authService.hashPassword(dto.newPassword);
    const now = new Date();

    const revokedCount = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newHash,
          tokenVersion: { increment: 1 },
        },
      });

      const revoked = await tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      return revoked.count;
    });

    this.collabEvents?.emitSessionsRevoked({
      userId,
      reason: 'Password changed; re-authentication required',
    });

    return { revokedSessions: revokedCount };
  }
}
