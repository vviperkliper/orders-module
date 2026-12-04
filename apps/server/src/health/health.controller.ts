import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../infrastructure/prisma/prisma.service.js';
import { RedisHealth } from '../infrastructure/queue/redis.health.js';

type CheckState = 'up' | 'down';
const CHECK_TIMEOUT_MS = 1_000;

/**
 * Liveness: the process is up (restart it if this fails).
 * Readiness: dependencies are reachable (stop routing traffic / jobs if this fails).
 * Each dependency check is time-boxed so a hung dependency can't hang the probe.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisHealth,
  ) {}

  @Get()
  live() {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('ready')
  async ready() {
    const [database, redis] = await Promise.all([
      probe(() => this.prisma.ping()),
      probe(() => this.redis.ping()),
    ]);
    const checks = { database, redis };
    if (database === 'down' || redis === 'down') {
      throw new ServiceUnavailableException({
        code: 'not_ready',
        message: 'A dependency is unavailable',
        details: { checks },
      });
    }
    return { status: 'ok', checks };
  }
}

async function probe(check: () => Promise<void>): Promise<CheckState> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}
