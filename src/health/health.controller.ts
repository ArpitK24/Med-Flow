import {
  Controller,
  Get,
  Injectable,
} from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthCheckResult,
  HealthIndicator,
  HealthIndicatorResult,
} from '@nestjs/terminus';
import { ApiTags, ApiOperation, ApiOkResponse } from '@nestjs/swagger';
import { PrismaService } from '@/prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Queue } from 'bullmq';
import type { ConnectionOptions } from 'bullmq';

// ─── Custom Health Indicators ──────────────────────────────────────────────────

@Injectable()
export class PrismaHealthIndicator extends HealthIndicator {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return this.getStatus(key, true);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown error';
      return this.getStatus(key, false, { message });
    }
  }
}

@Injectable()
export class RedisHealthIndicator extends HealthIndicator {
  constructor(private readonly config: ConfigService) {
    super();
  }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    let client: Redis | null = null;
    try {
      client = new Redis({
        host: this.config.get<string>('redis.host', { infer: true }),
        port: this.config.get<number>('redis.port', { infer: true }),
        password: this.config.get<string>('redis.password', { infer: true }),
        db: this.config.get<number>('redis.db', { infer: true }),
        // Short timeout for health check — don't block the probe
        connectTimeout: 2000,
        lazyConnect: true,
        maxRetriesPerRequest: 0,
      });

      const result: string = await client.ping();
      const isHealthy = result === 'PONG';
      return this.getStatus(key, isHealthy);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown error';
      return this.getStatus(key, false, { message });
    } finally {
      if (client) {
        client.disconnect();
      }
    }
  }
}

@Injectable()
export class BullMQHealthIndicator extends HealthIndicator {
  constructor(private readonly config: ConfigService) {
    super();
  }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    let queue: Queue | null = null;
    try {
      const connection: ConnectionOptions = {
        host: this.config.get<string>('redis.host', { infer: true }),
        port: this.config.get<number>('redis.port', { infer: true }),
        password: this.config.get<string>('redis.password', { infer: true }),
      };

      queue = new Queue('audit', { connection });

      const queueCounts = await queue.getJobCounts('active', 'waiting', 'failed');
      return this.getStatus(key, true, { ...queueCounts });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown error';
      return this.getStatus(key, false, { message });
    } finally {
      if (queue) {
        await queue.close();
      }
    }
  }
}

// ─── Health Controller ─────────────────────────────────────────────────────────

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly redisHealth: RedisHealthIndicator,
    private readonly bullmqHealth: BullMQHealthIndicator,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Basic health check' })
  @ApiOkResponse({ description: 'Service is healthy' })
  healthCheck(): { status: string; timestamp: string } {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness probe — verifies DB, Redis, and BullMQ connectivity',
  })
  @ApiOkResponse({ description: 'All dependencies are reachable' })
  @HealthCheck()
  readinessCheck(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.prismaHealth.isHealthy('prisma-db'),
      () => this.redisHealth.isHealthy('redis'),
      () => this.bullmqHealth.isHealthy('bullmq-audit-queue'),
    ]);
  }

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe — lightweight process check' })
  @ApiOkResponse({ description: 'Process is alive' })
  livenessCheck(): { status: string; timestamp: string } {
    return {
      status: 'alive',
      timestamp: new Date().toISOString(),
    };
  }
}