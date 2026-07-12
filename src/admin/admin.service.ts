import { Injectable, Inject, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { ConsultationStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RevenueQueryDto } from './dto/revenue-query.dto';
import { DateRangeQueryDto } from './dto/date-range-query.dto';
import { TopDoctorsQueryDto } from './dto/top-doctors-query.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

export interface DashboardStats {
  totalUsers: number;
  totalDoctors: number;
  totalConsultations: {
    today: number;
    week: number;
    month: number;
  };
  totalRevenue: {
    today: number;
    week: number;
    month: number;
  };
  activeConsultations: number;
  consultationsByStatus: Record<ConsultationStatus, number>;
}

export interface RevenueEntry {
  period: string;
  revenue: number;
  transactionCount: number;
}

export interface RevenueReport {
  startDate: string;
  endDate: string;
  granularity: string;
  entries: RevenueEntry[];
  totalRevenue: number;
  totalTransactions: number;
}

export interface ConsultationStats {
  startDate: string;
  endDate: string;
  totalConsultations: number;
  completedConsultations: number;
  averageDurationMinutes: number;
  completionRate: number;
  noShowRate: number;
  cancellationRate: number;
  dailyBreakdown: DailyConsultationEntry[];
}

export interface DailyConsultationEntry {
  date: string;
  count: number;
  completedCount: number;
  averageDurationMinutes: number;
}

export interface TopDoctor {
  doctorId: string;
  firstName: string;
  lastName: string;
  specialization: string;
  rating: number;
  totalReviews: number;
  consultationCount: number;
  revenue: number;
  avatarUrl: string | null;
}

export interface SystemHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  database: {
    status: 'up' | 'down';
    responseTimeMs: number;
  };
  redis: {
    status: 'up' | 'down';
    responseTimeMs: number;
  };
  queues: {
    audit: QueueHealth;
    notification: QueueHealth;
  };
}

export interface QueueHealth {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

// ─── Cache TTL ──────────────────────────────────────────────────────────────────

const DASHBOARD_CACHE_TTL = 60 * 1000; // 1 minute

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  async getDashboardStats(): Promise<DashboardStats> {
    const cacheKey = 'admin:dashboard:stats';

    try {
      const cached = await this.cache.get<DashboardStats>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (cacheError) {
      this.logger.warn(
        `Cache read failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(startOfDay);
    startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const [
      totalUsers,
      totalDoctors,
      consultationsToday,
      consultationsWeek,
      consultationsMonth,
      activeConsultations,
      revenueToday,
      revenueWeek,
      revenueMonth,
      statusGroups,
    ] = await Promise.all([
      this.prisma.user.count({ where: { role: 'PATIENT' } }),
      this.prisma.doctor.count({ where: { isActive: true } }),
      this.prisma.consultation.count({ where: { createdAt: { gte: startOfDay } } }),
      this.prisma.consultation.count({ where: { createdAt: { gte: startOfWeek } } }),
      this.prisma.consultation.count({ where: { createdAt: { gte: startOfMonth } } }),
      this.prisma.consultation.count({ where: { status: 'IN_PROGRESS' } }),
      this.aggregateRevenue(startOfDay, now),
      this.aggregateRevenue(startOfWeek, now),
      this.aggregateRevenue(startOfMonth, now),
      this.prisma.consultation.groupBy({
        by: ['status'],
        _count: { id: true },
      }),
    ]);

    const consultationsByStatus = {} as Record<ConsultationStatus, number>;
    for (const status of Object.values(ConsultationStatus)) {
      consultationsByStatus[status] = 0;
    }
    for (const group of statusGroups) {
      consultationsByStatus[group.status as ConsultationStatus] = group._count.id;
    }

    const result: DashboardStats = {
      totalUsers,
      totalDoctors,
      totalConsultations: {
        today: consultationsToday,
        week: consultationsWeek,
        month: consultationsMonth,
      },
      totalRevenue: {
        today: revenueToday,
        week: revenueWeek,
        month: revenueMonth,
      },
      activeConsultations,
      consultationsByStatus,
    };

    try {
      await this.cache.set(cacheKey, result, DASHBOARD_CACHE_TTL);
    } catch (cacheError) {
      this.logger.warn(
        `Cache write failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    return result;
  }

  async getRevenueReport(query: RevenueQueryDto): Promise<RevenueReport> {
    const { startDate, endDate, granularity } = query;
    const start = new Date(startDate);
    const end = new Date(endDate);

    let dateFormat: string;
    switch (granularity) {
      case 'week':
        dateFormat = 'YYYY-"W"IW';
        break;
      case 'month':
        dateFormat = 'YYYY-MM';
        break;
      case 'day':
      default:
        dateFormat = 'YYYY-MM-DD';
        break;
    }

    const rows: Array<{ period: string; revenue: bigint; count: bigint }> =
      await this.prisma.$queryRaw`
        SELECT
          TO_CHAR(p."createdAt", ${dateFormat})::VARCHAR AS period,
          COALESCE(SUM(p.amount), 0)::BIGINT AS revenue,
          COUNT(p.id)::BIGINT AS count
        FROM payments p
        WHERE p."createdAt" >= ${start}
          AND p."createdAt" <= ${end}
          AND p.status = 'COMPLETED'
        GROUP BY TO_CHAR(p."createdAt", ${dateFormat})
        ORDER BY period ASC
      `;

    const entries: RevenueEntry[] = rows.map((row) => ({
      period: row.period,
      revenue: Number(row.revenue),
      transactionCount: Number(row.count),
    }));

    const totalRevenue = entries.reduce((sum, entry) => sum + entry.revenue, 0);
    const totalTransactions = entries.reduce(
      (sum, entry) => sum + entry.transactionCount,
      0,
    );

    return {
      startDate,
      endDate,
      granularity,
      entries,
      totalRevenue,
      totalTransactions,
    };
  }

  async getConsultationStats(
    query: DateRangeQueryDto,
  ): Promise<ConsultationStats> {
    const { startDate, endDate } = query;
    const start = new Date(startDate);
    const end = new Date(endDate);

    const [totalCount, completedCount, noShowCount, cancelledCount, avgDurationRows, dailyBreakdown] =
      await Promise.all([
        this.prisma.consultation.count({
          where: { createdAt: { gte: start, lte: end } },
        }),
        this.prisma.consultation.count({
          where: {
            createdAt: { gte: start, lte: end },
            status: 'COMPLETED',
          },
        }),
        this.prisma.consultation.count({
          where: {
            createdAt: { gte: start, lte: end },
            status: 'NO_SHOW',
          },
        }),
        this.prisma.consultation.count({
          where: {
            createdAt: { gte: start, lte: end },
            status: 'CANCELLED',
          },
        }),
        this.prisma.$queryRaw<Array<{ avg_duration: number | null }>>`
          SELECT AVG(EXTRACT(EPOCH FROM ("endedAt" - "startedAt")) / 60.0) AS avg_duration
          FROM consultations
          WHERE "createdAt" >= ${start}
            AND "createdAt" <= ${end}
            AND status = 'COMPLETED'
            AND "startedAt" IS NOT NULL
            AND "endedAt" IS NOT NULL
        `,
        this.getDailyConsultationBreakdown(start, end),
      ]);

    let averageDurationMinutes = 0;
    if (avgDurationRows[0]?.avg_duration !== null) {
      averageDurationMinutes = avgDurationRows[0].avg_duration!;
    }

    const completionRate = totalCount > 0 ? completedCount / totalCount : 0;
    const noShowRate = totalCount > 0 ? noShowCount / totalCount : 0;
    const cancellationRate = totalCount > 0 ? cancelledCount / totalCount : 0;

    return {
      startDate,
      endDate,
      totalConsultations: totalCount,
      completedConsultations: completedCount,
      averageDurationMinutes: Math.round(averageDurationMinutes * 100) / 100,
      completionRate: Math.round(completionRate * 10000) / 100,
      noShowRate: Math.round(noShowRate * 10000) / 100,
      cancellationRate: Math.round(cancellationRate * 10000) / 100,
      dailyBreakdown,
    };
  }

  async getTopDoctors(query: TopDoctorsQueryDto): Promise<TopDoctor[]> {
    const { limit, period } = query;

    const startDate = this.getPeriodStartDate(period);

    const rows: Array<{
      doctorId: string;
      firstName: string;
      lastName: string;
      specialization: string;
      rating: number;
      totalReviews: number;
      consultationCount: bigint;
      revenue: bigint;
      avatarUrl: string | null;
    }> = await this.prisma.$queryRaw`
      SELECT
        d.id AS "doctorId",
        p."firstName",
        p."lastName",
        d.specialization,
        d.rating,
        d."totalReviews",
        COUNT(c.id)::BIGINT AS "consultationCount",
        COALESCE(SUM(py.amount), 0)::BIGINT AS revenue,
        p."avatarUrl"
      FROM doctors d
      INNER JOIN users u ON u.id = d."userId"
      INNER JOIN profiles p ON p."userId" = d."userId"
      LEFT JOIN consultations c ON c."doctorId" = d.id
        AND c."createdAt" >= ${startDate}
        AND c.status IN ('COMPLETED', 'IN_PROGRESS')
      LEFT JOIN payments py ON py."consultationId" = c.id
        AND py.status = 'COMPLETED'
      WHERE d."isActive" = true
      GROUP BY d.id, p."firstName", p."lastName", d.specialization, d.rating, d."totalReviews", p."avatarUrl"
      ORDER BY revenue DESC, "consultationCount" DESC
      LIMIT ${limit}
    `;

    return rows.map((row) => ({
      doctorId: row.doctorId,
      firstName: row.firstName,
      lastName: row.lastName,
      specialization: row.specialization,
      rating: row.rating,
      totalReviews: row.totalReviews,
      consultationCount: Number(row.consultationCount),
      revenue: Number(row.revenue),
      avatarUrl: row.avatarUrl,
    }));
  }

  async getSystemHealth(): Promise<SystemHealth> {
    const timestamp = new Date().toISOString();
    let isHealthy = true;
    let isDegraded = false;

    // Database health check
    let dbStatus: 'up' | 'down' = 'up';
    let dbResponseTimeMs = 0;
    try {
      const dbStart = Date.now();
      await this.prisma.$queryRaw`SELECT 1`;
      dbResponseTimeMs = Date.now() - dbStart;
    } catch {
      dbStatus = 'down';
      isHealthy = false;
    }

    // Redis health check
    let redisStatus: 'up' | 'down' = 'up';
    let redisResponseTimeMs = 0;
    try {
      const redisStart = Date.now();
      await this.cache.set('health:ping', 'pong', 5000);
      await this.cache.get('health:ping');
      redisResponseTimeMs = Date.now() - redisStart;
    } catch {
      redisStatus = 'down';
      isDegraded = true;
    }

    // Queue health checks
    let auditQueueHealth: QueueHealth;
    let notificationQueueHealth: QueueHealth;
    try {
      [auditQueueHealth, notificationQueueHealth] = await Promise.all([
        this.getQueueHealth('audit'),
        this.getQueueHealth('notification'),
      ]);
    } catch {
      auditQueueHealth = { waiting: -1, active: -1, completed: -1, failed: -1, delayed: -1 };
      notificationQueueHealth = { waiting: -1, active: -1, completed: -1, failed: -1, delayed: -1 };
      isDegraded = true;
    }

    let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
    if (isHealthy && isDegraded) {
      status = 'degraded';
    } else if (!isHealthy) {
      status = 'unhealthy';
    }

    return {
      status,
      timestamp,
      database: {
        status: dbStatus,
        responseTimeMs: dbResponseTimeMs,
      },
      redis: {
        status: redisStatus,
        responseTimeMs: redisResponseTimeMs,
      },
      queues: {
        audit: auditQueueHealth,
        notification: notificationQueueHealth,
      },
    };
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private async aggregateRevenue(startDate: Date, endDate: Date): Promise<number> {
    const result: Array<{ total: bigint }> = await this.prisma.$queryRaw`
      SELECT COALESCE(SUM(amount), 0)::BIGINT AS total
      FROM payments
      WHERE "createdAt" >= ${startDate}
        AND "createdAt" <= ${endDate}
        AND status = 'COMPLETED'
    `;
    return Number(result[0]?.total ?? 0);
  }

  private async getDailyConsultationBreakdown(
    start: Date,
    end: Date,
  ): Promise<DailyConsultationEntry[]> {
    const rows: Array<{
      date: string;
      count: bigint;
      completedCount: bigint;
      avgDuration: number | null;
    }> = await this.prisma.$queryRaw`
      SELECT
        c.day::VARCHAR AS date,
        COUNT(cons.id)::BIGINT AS count,
        COUNT(CASE WHEN cons.status = 'COMPLETED' THEN 1 END)::BIGINT AS "completedCount",
        AVG(
          CASE
            WHEN cons."startedAt" IS NOT NULL AND cons."endedAt" IS NOT NULL
            THEN EXTRACT(EPOCH FROM (cons."endedAt" - cons."startedAt")) / 60.0
          END
        ) AS "avgDuration"
      FROM (
        SELECT generate_series(
          DATE(${start}::timestamp),
          DATE(${end}::timestamp),
          INTERVAL '1 day'
        )::DATE AS day
      ) c
      LEFT JOIN consultations cons ON DATE(cons."createdAt") = c.day
        AND cons."createdAt" >= ${start}
        AND cons."createdAt" <= ${end}
      GROUP BY c.day
      ORDER BY c.day ASC
    `;

    return rows.map((row) => ({
      date: row.date,
      count: Number(row.count),
      completedCount: Number(row.completedCount),
      averageDurationMinutes: row.avgDuration !== null
        ? Math.round(row.avgDuration * 100) / 100
        : 0,
    }));
  }

  private getPeriodStartDate(period: 'week' | 'month' | 'year'): Date {
    const now = new Date();
    switch (period) {
      case 'week': {
        const start = new Date(now);
        start.setDate(start.getDate() - 7);
        return start;
      }
      case 'month': {
        const start = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate());
        return start;
      }
      case 'year': {
        const start = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
        return start;
      }
    }
  }

  private async getQueueHealth(queueName: string): Promise<QueueHealth> {
    // Use dynamic import to get Queue from bullmq
    const { Queue: BullQueue } = await import('bullmq');

    const redisConfig = {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
      password: process.env.REDIS_PASSWORD || undefined,
    };

    const queue = new BullQueue(queueName, { connection: redisConfig });

    try {
      const [waiting, active, completed, failed, delayed] = await Promise.all([
        queue.getWaitingCount(),
        queue.getActiveCount(),
        queue.getCompletedCount(),
        queue.getFailedCount(),
        queue.getDelayedCount(),
      ]);

      await queue.close();

      return { waiting, active, completed, failed, delayed };
    } catch {
      await queue.close().catch(() => undefined);
      return { waiting: -1, active: -1, completed: -1, failed: -1, delayed: -1 };
    }
  }

  private stringifyError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}