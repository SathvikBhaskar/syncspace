import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  services: {
    database: 'up' | 'down';
    redis: 'up' | 'down';
  };
}

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Check API, PostgreSQL, and Redis health' })
  @ApiResponse({ status: 200, description: 'All core backing services are reachable' })
  @ApiResponse({ status: 503, description: 'One or more backing services are unavailable' })
  async check(): Promise<HealthResponse> {
    const [dbUp, redisUp] = await Promise.all([
      this.prisma.isHealthy(),
      this.redis.isHealthy(),
    ]);

    const payload: HealthResponse = {
      status: dbUp && redisUp ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        database: dbUp ? 'up' : 'down',
        redis: redisUp ? 'up' : 'down',
      },
    };

    if (!dbUp || !redisUp) {
      throw new ServiceUnavailableException(payload);
    }

    return payload;
  }
}
