import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

/**
 * Protects cookie-authenticated endpoints (/auth/refresh, /auth/logout) against CSRF.
 * Requires the custom non-simple header `X-Requested-With: SyncSpace` (triggering CORS
 * preflight for cross-origin XHR/fetch) and validates `Origin` when present.
 */
@Injectable()
export class CsrfOriginGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    const customHeader = request.header('x-requested-with');
    if (customHeader !== 'SyncSpace') {
      throw new ForbiddenException('Missing required CSRF protection header');
    }

    const origin = request.header('origin');
    if (origin) {
      const allowedOrigins = this.configService
        .get<string>('CORS_ORIGIN', 'http://localhost:5173')
        .split(',')
        .map((item) => item.trim());

      if (!allowedOrigins.includes(origin)) {
        throw new ForbiddenException('Request origin is not allowed');
      }
    }

    return true;
  }
}
