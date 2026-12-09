import { plainToInstance } from 'class-transformer';
import { IsInt, IsOptional, IsString, MinLength, validateSync, Max, Min } from 'class-validator';

export class EnvironmentVariables {
  @IsString()
  @MinLength(1)
  DATABASE_URL: string;

  @IsString()
  @MinLength(1)
  REDIS_HOST: string = 'localhost';

  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT: number = 6380;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @IsInt()
  @Min(0)
  @Max(15)
  REDIS_DB: number = 0;

  @IsOptional()
  @IsString()
  NODE_ENV: string = 'development';

  @IsOptional()
  @IsString()
  COOKIE_SECURE?: string;

  @IsOptional()
  @IsString()
  SWAGGER_ENABLED?: string;

  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3001;

  @IsInt()
  @Min(1)
  THROTTLE_LIMIT: number = 100;

  @IsString()
  @MinLength(1)
  CORS_ORIGIN: string = 'http://localhost:5173';

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET: string;

  @IsString()
  @MinLength(1)
  JWT_ACCESS_EXPIRES_IN: string = '15m';

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET: string;

  @IsString()
  @MinLength(1)
  JWT_REFRESH_EXPIRES_IN: string = '7d';
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(`Environment validation failed:\n${errors.toString()}`);
  }

  if (validatedConfig.TRUST_PROXY !== undefined) {
    const tp = validatedConfig.TRUST_PROXY.trim();
    const validTrustProxy =
      tp === '0' ||
      tp === 'false' ||
      tp === 'loopback' ||
      tp === 'linklocal' ||
      tp === 'uniquelocal' ||
      /^[1-9]\d*$/.test(tp);
    if (!validTrustProxy) {
      throw new Error(
        'TRUST_PROXY must be a non-negative integer hop count, false, loopback, linklocal, or uniquelocal (never blind true).',
      );
    }
  }

  if (validatedConfig.NODE_ENV === 'production') {
    if (validatedConfig.JWT_ACCESS_SECRET === validatedConfig.JWT_REFRESH_SECRET) {
      throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production.');
    }

    const placeholderPattern =
      /change_me|replace_with|prod_verify_|not_for_live_use|syncspace_ci_password|test-access-secret|test-refresh-secret|example_secret|local_dev_password/i;

    if (
      placeholderPattern.test(validatedConfig.JWT_ACCESS_SECRET) ||
      placeholderPattern.test(validatedConfig.JWT_REFRESH_SECRET)
    ) {
      throw new Error(
        'Production JWT secrets cannot use known placeholder or test fallback values.',
      );
    }

    let dbPassword = '';
    try {
      dbPassword = decodeURIComponent(new URL(validatedConfig.DATABASE_URL).password);
    } catch {
      throw new Error('DATABASE_URL must be a valid connection URL in production.');
    }

    if (!dbPassword || dbPassword === 'postgres' || placeholderPattern.test(dbPassword)) {
      throw new Error(
        'Production DATABASE_URL password must be explicitly configured and must not use known placeholder values.',
      );
    }
  }

  return validatedConfig;
}
