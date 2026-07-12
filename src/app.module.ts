import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { CacheModule } from '@nestjs/cache-manager';

// ─── Config ────────────────────────────────────────────────────────────────────
import appConfig from '@/config/app.config';
import jwtConfig from '@/config/jwt.config';
import redisConfig from '@/config/redis.config';
import throttleConfig from '@/config/throttle.config';

// ─── Core ──────────────────────────────────────────────────────────────────────
import { PrismaModule } from '@/prisma/prisma.module';
import { HealthModule } from '@/health/health.module';

// ─── Feature modules (to be created by other agents) ───────────────────────────
import { AuthModule } from '@/auth/auth.module';
import { UserModule } from '@/user/user.module';
import { DoctorModule } from '@/doctor/doctor.module';
import { BookingModule } from '@/booking/booking.module';
import { ConsultationModule } from '@/consultation/consultation.module';
import { PrescriptionModule } from '@/prescription/prescription.module';
import { SearchModule } from '@/search/search.module';
import { AdminModule } from '@/admin/admin.module';
import { AuditModule } from '@/audit/audit.module';
import { JobsModule } from '@/jobs/jobs.module';

@Module({
  imports: [
    // ── Configuration ─────────────────────────────────────────────────────────
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
      load: [appConfig, jwtConfig, redisConfig, throttleConfig],
    }),

    // ── Prisma (global — provides PrismaService everywhere) ──────────────────
    PrismaModule,

    // ── Rate limiting ────────────────────────────────────────────────────────
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          name: 'short',
          ttl: config.get<number>('throttle.ttl', { infer: true }) * 1000,
          limit: config.get<number>('throttle.limit', { infer: true }),
        },
      ],
    }),

    // ── Apply ThrottlerGuard globally ────────────────────────────────────────
    // (registered as a provider below)

    // ── Redis-backed cache ───────────────────────────────────────────────────
    CacheModule.registerAsync({
      isGlobal: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        // Dynamic import for cache-manager-ioredis-yet
        const { redisStore } = await import('cache-manager-ioredis-yet');
        const store = await redisStore({
          host: config.get<string>('redis.host', { infer: true }),
          port: config.get<number>('redis.port', { infer: true }),
          password: config.get<string>('redis.password', { infer: true }) || undefined,
          db: config.get<number>('redis.db', { infer: true }),
          ttl: 60 * 1000, // default 60s TTL
        });
        return { store };
      },
    }),

    // ── BullMQ job queues ────────────────────────────────────────────────────
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('redis.host', { infer: true }),
          port: config.get<number>('redis.port', { infer: true }),
          password: config.get<string>('redis.password', { infer: true }) || undefined,
        },
        defaultJobOptions: {
          removeOnComplete: { count: 1000 },
          removeOnFail: { count: 5000 },
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        },
      }),
    }),
    BullModule.registerQueue(
      { name: 'audit' },
      { name: 'notification' },
    ),

    // ── Health checks ────────────────────────────────────────────────────────
    HealthModule,

    // ── Feature modules ──────────────────────────────────────────────────────
    AuthModule,
    UserModule,
    DoctorModule,
    BookingModule,
    ConsultationModule,
    PrescriptionModule,
    SearchModule,
    AdminModule,
    AuditModule,
    JobsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}