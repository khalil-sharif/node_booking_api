import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from './common/prisma/prisma.service';
import { RedisService } from './common/redis/redis.service';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get('health')
  async health() {
    const checks = { database: 'down', redis: 'down' };
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.database = 'up';
    } catch {
      /* left as down */
    }
    try {
      await this.redis.client.ping();
      checks.redis = 'up';
    } catch {
      /* left as down */
    }
    const ok = Object.values(checks).every((v) => v === 'up');
    return { status: ok ? 'ok' : 'degraded', checks, timestamp: new Date().toISOString() };
  }
}
