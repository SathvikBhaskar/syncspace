import {
  ConflictException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from './decorators/current-user.decorator';
import type { LoginDto } from './dto/login.dto';
import type { RegisterDto } from './dto/register.dto';
import { SAFE_USER_SELECT, type JwtPayload } from './strategies/jwt.strategy';

// Valid Argon2id dummy hash used when a login email does not exist so response timing
// stays comparable to real password verification (mitigates timing-based user enumeration).
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$dGVzdGR1bW15c2FsdA$K3bN7q2O6mH5fS6l4sA0cYJmB2x9rZ1vU8nW0kP2eE4';

const AVATAR_PALETTE = [
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#d97706',
  '#dc2626',
  '#0891b2',
  '#4f46e5',
];

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

export interface RequestMetadata {
  userAgent?: string;
  ipAddress?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
  ) {}

  async register(dto: RegisterDto, meta: RequestMetadata = {}): Promise<AuthSessionResult> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await this.hashPassword(dto.password);
    const avatarColor = AVATAR_PALETTE[Math.floor(Math.random() * AVATAR_PALETTE.length)];
    const rawRefreshToken = this.generateOpaqueToken();
    const tokenHash = this.hashToken(rawRefreshToken);
    const familyId = randomUUID();
    const expiresAt = this.getRefreshExpiryDate();

    const { user, tokenVersion } = await this.prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email,
          name: dto.name.trim(),
          passwordHash,
          avatarColor,
        },
        select: {
          ...SAFE_USER_SELECT,
          tokenVersion: true,
        },
      });

      await tx.refreshToken.create({
        data: {
          userId: createdUser.id,
          tokenHash,
          familyId,
          expiresAt,
          userAgent: meta.userAgent,
          ipAddress: meta.ipAddress,
        },
      });

      const { tokenVersion: tv, ...safeCreatedUser } = createdUser;
      return { user: safeCreatedUser, tokenVersion: tv };
    });

    const accessToken = await this.signAccessToken(user, tokenVersion);

    return { accessToken, refreshToken: rawRefreshToken, user };
  }

  async login(dto: LoginDto, meta: RequestMetadata = {}): Promise<AuthSessionResult> {
    const email = dto.email.trim().toLowerCase();
    const userWithHash = await this.prisma.user.findUnique({
      where: { email },
      select: {
        ...SAFE_USER_SELECT,
        passwordHash: true,
        tokenVersion: true,
      },
    });

    if (!userWithHash) {
      try {
        await argon2.verify(DUMMY_PASSWORD_HASH, dto.password);
      } catch {
        // Ignore dummy hash failure; always return uniform auth error.
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordValid = await this.verifyPassword(userWithHash.passwordHash, dto.password);
    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const { passwordHash: _removed, tokenVersion, ...safeUser } = userWithHash;
    const rawRefreshToken = this.generateOpaqueToken();
    const tokenHash = this.hashToken(rawRefreshToken);
    const familyId = randomUUID();
    const expiresAt = this.getRefreshExpiryDate();

    await this.prisma.refreshToken.create({
      data: {
        userId: safeUser.id,
        tokenHash,
        familyId,
        expiresAt,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
      },
    });

    const accessToken = await this.signAccessToken(safeUser, tokenVersion);

    return { accessToken, refreshToken: rawRefreshToken, user: safeUser };
  }

  async refresh(rawRefreshToken: string | undefined, meta: RequestMetadata = {}): Promise<AuthSessionResult> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is missing');
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const now = new Date();

    const rotationResult = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            select: {
              ...SAFE_USER_SELECT,
              tokenVersion: true,
            },
          },
        },
      });

      if (!existing) {
        return { kind: 'missing' as const };
      }

      if (existing.revokedAt !== null) {
        // Refresh token reuse detected: revoke the entire token family immediately.
        await tx.refreshToken.updateMany({
          where: {
            familyId: existing.familyId,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });
        return { kind: 'reused' as const };
      }

      if (existing.expiresAt <= now) {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: now },
        });
        return { kind: 'expired' as const };
      }

      const nextRawToken = this.generateOpaqueToken();
      const nextTokenHash = this.hashToken(nextRawToken);
      const nextExpiresAt = this.getRefreshExpiryDate();

      const replacement = await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          tokenHash: nextTokenHash,
          familyId: existing.familyId,
          expiresAt: nextExpiresAt,
          userAgent: meta.userAgent,
          ipAddress: meta.ipAddress,
        },
      });

      const updated = await tx.refreshToken.updateMany({
        where: {
          id: existing.id,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
          replacedById: replacement.id,
        },
      });

      if (updated.count !== 1) {
        // Concurrent request raced on the same token; treat as reuse/conflict and revoke family.
        await tx.refreshToken.updateMany({
          where: {
            familyId: existing.familyId,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        return { kind: 'reused' as const };
      }

      const { tokenVersion: rotatedTv, ...safeRotatedUser } = existing.user;
      return {
        kind: 'rotated' as const,
        nextRawToken,
        user: safeRotatedUser,
        tokenVersion: rotatedTv,
      };
    });

    if (rotationResult.kind === 'missing') {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (rotationResult.kind === 'reused') {
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    if (rotationResult.kind === 'expired') {
      throw new UnauthorizedException('Refresh token has expired');
    }

    const accessToken = await this.signAccessToken(
      rotationResult.user,
      rotationResult.tokenVersion,
    );
    return {
      accessToken,
      refreshToken: rotationResult.nextRawToken,
      user: rotationResult.user,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    await this.prisma.refreshToken.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async logoutAll(userId: string): Promise<number> {
    const revokedCount = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      });

      const result = await tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      return result.count;
    });

    this.collabEvents?.emitSessionsRevoked({
      userId,
      reason: 'All sessions were revoked',
    });
    return revokedCount;
  }

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
    });
  }

  async verifyPassword(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  generateOpaqueToken(): string {
    return randomBytes(48).toString('base64url');
  }

  hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  getRefreshMaxAgeMs(): number {
    const raw = this.configService.get<string>('JWT_REFRESH_EXPIRES_IN', '7d');
    return parseDurationToMs(raw, 7 * 24 * 60 * 60 * 1000);
  }

  private getRefreshExpiryDate(): Date {
    return new Date(Date.now() + this.getRefreshMaxAgeMs());
  }

  private async signAccessToken(user: AuthenticatedUser, tokenVersion: number): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      type: 'access',
      tv: tokenVersion,
    };
    return this.jwtService.signAsync(payload);
  }
}

export function parseDurationToMs(duration: string, fallbackMs: number): number {
  const match = /^(\d+)([smhd])$/.exec(duration.trim());
  if (!match) {
    return fallbackMs;
  }
  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return value * (multipliers[unit] ?? 1_000);
}
