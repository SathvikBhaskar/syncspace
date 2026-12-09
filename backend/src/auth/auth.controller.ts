import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { CsrfOriginGuard } from '../common/guards/csrf-origin.guard';
import { AuthService, type AuthSessionResult } from './auth.service';
import { CurrentUser, type AuthenticatedUser } from './decorators/current-user.decorator';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

export const REFRESH_COOKIE_NAME = 'syncspace_refresh_token';

const AUTH_THROTTLE_LIMIT = Number(process.env.THROTTLE_AUTH_LIMIT ?? 25);

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @Post('register')
  @Throttle({ default: { limit: AUTH_THROTTLE_LIMIT, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a new user account' })
  @ApiResponse({ status: 201, description: 'User registered and session started' })
  @ApiResponse({ status: 409, description: 'Email already registered' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accessToken: string; user: AuthenticatedUser }> {
    const session = await this.authService.register(dto, this.extractMeta(req));
    this.setRefreshCookie(res, session.refreshToken);
    return this.toPublicSession(session);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: AUTH_THROTTLE_LIMIT, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate with email and password' })
  @ApiResponse({ status: 200, description: 'Authenticated successfully' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accessToken: string; user: AuthenticatedUser }> {
    const session = await this.authService.login(dto, this.extractMeta(req));
    this.setRefreshCookie(res, session.refreshToken);
    return this.toPublicSession(session);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfOriginGuard)
  @Throttle({ default: { limit: AUTH_THROTTLE_LIMIT * 2, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate refresh token cookie and issue new access token' })
  @ApiResponse({ status: 200, description: 'Session refreshed' })
  @ApiResponse({ status: 401, description: 'Missing, expired, or reused refresh token' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accessToken: string; user: AuthenticatedUser }> {
    const rawCookie = (req.cookies as Record<string, string | undefined> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    try {
      const session = await this.authService.refresh(rawCookie, this.extractMeta(req));
      this.setRefreshCookie(res, session.refreshToken);
      return this.toPublicSession(session);
    } catch (error) {
      this.clearRefreshCookie(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfOriginGuard)
  @ApiOperation({ summary: 'Revoke current refresh token session and clear cookie' })
  @ApiResponse({ status: 200, description: 'Logged out' })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: true }> {
    const rawCookie = (req.cookies as Record<string, string | undefined> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    await this.authService.logout(rawCookie);
    this.clearRefreshCookie(res);
    return { success: true };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke all active sessions for the current user' })
  @ApiResponse({ status: 200, description: 'All sessions revoked' })
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ revokedSessions: number }> {
    const revokedSessions = await this.authService.logoutAll(user.id);
    this.clearRefreshCookie(res);
    return { revokedSessions };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get currently authenticated user' })
  @ApiResponse({ status: 200, description: 'Authenticated user profile' })
  me(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }

  private toPublicSession(session: AuthSessionResult): {
    accessToken: string;
    user: AuthenticatedUser;
  } {
    return {
      accessToken: session.accessToken,
      user: session.user,
    };
  }

  private extractMeta(req: Request): { userAgent?: string; ipAddress?: string } {
    return {
      userAgent: req.header('user-agent')?.slice(0, 255),
      ipAddress: req.ip,
    };
  }

  private cookieBaseOptions(): CookieOptions {
    const isProd = this.configService.get<string>('NODE_ENV') === 'production';
    const cookieSecure = this.configService.get<string>('COOKIE_SECURE');
    const secure = cookieSecure !== undefined ? cookieSecure === 'true' : isProd;
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/api/v1/auth',
    };
  }

  private setRefreshCookie(res: Response, token: string): void {
    res.cookie(REFRESH_COOKIE_NAME, token, {
      ...this.cookieBaseOptions(),
      maxAge: this.authService.getRefreshMaxAgeMs(),
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, this.cookieBaseOptions());
  }
}
