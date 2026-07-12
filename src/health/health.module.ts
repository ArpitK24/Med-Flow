import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@/prisma/prisma.module';
import {
  HealthController,
  PrismaHealthIndicator,
  RedisHealthIndicator,
  BullMQHealthIndicator,
} from '@/health/health.controller';

@Module({
  imports: [TerminusModule, PrismaModule, ConfigModule],
  controllers: [HealthController],
  providers: [PrismaHealthIndicator, RedisHealthIndicator, BullMQHealthIndicator],
})
export class HealthModule {}