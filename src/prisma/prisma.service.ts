import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Prisma connection failed: ${message}`);
    }

    // Register Prisma soft-delete and query-logging middleware here if needed
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this as any).$on('query', (event: { query: string; duration: number }) => {
      if (event.duration > 100) {
        console.warn(
          `Slow query (${event.duration}ms): ${event.query.substring(0, 200)}`,
        );
      }
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.$disconnect();
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown error';
      console.error(`Prisma disconnection error: ${message}`);
    }
  }

  /**
   * Enable Prisma graceful shutdown hooks.
   * Call this during NestJS app shutdown to ensure DB connections are cleaned up.
   */
  async enableShutdownHooks(): Promise<void> {
    // PrismaClient in newer versions handles this via $disconnect in onModuleDestroy.
    // This method is kept for explicit lifecycle control if needed.
  }
}