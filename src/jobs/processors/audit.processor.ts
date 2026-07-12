import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { CreateAuditLogDto } from '@/audit/dto/create-audit-log.dto';
import { DataClassification } from '@prisma/client';

@Processor('audit', { concurrency: 5 })
export class AuditProcessor extends WorkerHost {
  private readonly logger = new Logger(AuditProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job<CreateAuditLogDto, unknown, string>): Promise<void> {
    if (job.name !== 'audit-log') {
      this.logger.warn(`Unknown audit job type: ${job.name}`);
      return;
    }

    const dto: CreateAuditLogDto = job.data;

    try {
      await this.prisma.auditLog.create({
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
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to write audit log (attempt ${job.attemptsMade}/${job.opts?.attempts ?? 3}): ${message}`,
      );
      throw error; // Re-throw to trigger BullMQ retry
    }
  }
}