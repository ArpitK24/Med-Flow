import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Prisma, DataClassification, AuditLog } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { CreateAuditLogDto } from './dto/create-audit-log.dto';
import { AuditLogQueryDto } from './dto/audit-log-query.dto';
import {
  PaginationQueryDto,
  getSkipValue,
  buildPaginationMeta,
} from '@/common/dto/pagination.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('audit') private readonly auditQueue: Queue,
  ) {}

  async createLog(dto: CreateAuditLogDto): Promise<void> {
    try {
      await this.auditQueue.add('audit-log', dto, {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch (error) {
      this.logger.error(
        `Failed to enqueue audit log: ${this.stringifyError(error)}`,
      );
    }
  }

  async createLogSync(dto: CreateAuditLogDto): Promise<AuditLog> {
    return this.prisma.auditLog.create({
      data: {
        userId: dto.userId,
        action: dto.action,
        resourceType: dto.resourceType,
        resourceId: dto.resourceId,
        ipAddress: dto.ipAddress,
        userAgent: dto.userAgent,
        requestPayload: dto.requestPayload !== undefined
          ? (typeof dto.requestPayload === 'string'
            ? dto.requestPayload
            : JSON.stringify(dto.requestPayload))
          : undefined,
        responsePayload: dto.responsePayload !== undefined
          ? (typeof dto.responsePayload === 'string'
            ? dto.responsePayload
            : JSON.stringify(dto.responsePayload))
          : undefined,
        classification: dto.classification ?? DataClassification.INTERNAL,
      },
    });
  }

  async queryLogs(
    query: AuditLogQueryDto,
  ): Promise<PaginatedResponse<AuditLog>> {
    const { page, limit, sortBy, sortOrder, userId, action, resourceType, startDate, endDate } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.AuditLogWhereInput = {
      ...(userId && { userId }),
      ...(action && { action }),
      ...(resourceType && { resourceType }),
      ...(startDate && { createdAt: { gte: new Date(startDate) } }),
      ...(endDate && { createdAt: { lte: new Date(endDate) } }),
    };

    // Merge date range if both provided
    if (startDate && endDate) {
      where.createdAt = { gte: new Date(startDate), lte: new Date(endDate) };
    }

    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: {
          [sortBy ?? 'createdAt']: sortOrder ?? 'desc',
        },
        skip,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      data: logs,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getLogsByUser(
    userId: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedResponse<AuditLog>> {
    const { page, limit, sortBy, sortOrder } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.AuditLogWhereInput = { userId };

    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: {
          [sortBy ?? 'createdAt']: sortOrder ?? 'desc',
        },
        skip,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      data: logs,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private stringifyError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}