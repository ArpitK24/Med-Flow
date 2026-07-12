import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  Prisma,
  Consultation,
  AvailabilitySlot,
  ConsultationStatus,
} from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  getSkipValue,
  buildPaginationMeta,
} from '@/common/dto/pagination.dto';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { DoctorBookingQueryDto } from './dto/doctor-booking-query.dto';
import { BookingSagaService } from './booking.saga';

// ─── Response Types ─────────────────────────────────────────────────────────────

export interface ConsultationDetail {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string | null;
  status: ConsultationStatus;
  scheduledAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
  notes: string | null;
  diagnosis: string | null;
  followUpRecommended: boolean;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  patient: {
    id: string;
    email: string;
    profile: {
      firstName: string;
      lastName: string;
      phone: string | null;
    } | null;
  };
  doctor: {
    id: string;
    specialization: string;
    consultationFee: number;
    user: {
      profile: {
        firstName: string;
        lastName: string;
      } | null;
    };
  };
  slot: {
    id: string;
    date: Date;
    startTime: Date;
    endTime: Date;
  } | null;
  payment: {
    id: string;
    amount: number;
    method: string;
    status: string;
    createdAt: Date;
  } | null;
}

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
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingSaga: BookingSagaService,
    @InjectQueue('notification') private readonly notificationQueue: Queue,
    @InjectQueue('audit') private readonly auditQueue: Queue,
  ) {}

  async createBooking(
    patientId: string,
    dto: CreateBookingDto,
  ): Promise<Consultation> {
    // Validate the slot exists, is available, and belongs to a doctor
    const slot = await this.validateSlotAvailability(dto.slotId);
    const doctorId = slot.doctorId;

    // Check that the patient does not already have a booking with the same idempotencyKey
    const existingConsultation = await this.prisma.consultation.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });

    if (existingConsultation) {
      // Return the existing consultation (idempotent behavior)
      return existingConsultation;
    }

    // Execute the booking saga
    const consultation = await this.bookingSaga.executeBooking({
      patientId,
      doctorId,
      slotId: dto.slotId,
      idempotencyKey: dto.idempotencyKey,
      consultationFee: slot.doctor.consultationFee,
      scheduledAt: slot.startTime,
      notes: dto.notes,
    });

    return consultation;
  }

  async cancelBooking(
    userId: string,
    consultationId: string,
    reason: string,
  ): Promise<Consultation> {
    const consultation = await this.prisma.consultation.findUnique({
      where: { id: consultationId },
      include: { slot: true, payment: true },
    });

    if (!consultation) {
      throw new NotFoundException(
        `Consultation with id "${consultationId}" not found`,
      );
    }

    // Only the patient who owns the booking, or an admin, can cancel
    if (consultation.patientId !== userId) {
      throw new ForbiddenException(
        'You do not have permission to cancel this booking',
      );
    }

    // Only SCHEDULED consultations can be cancelled
    if (consultation.status !== 'SCHEDULED') {
      throw new ConflictException(
        `Cannot cancel a consultation with status "${consultation.status}"`,
      );
    }

    // Perform cancellation within a transaction
    const updatedConsultation = await this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        // 1. Update consultation status
        const cancelled = await tx.consultation.update({
          where: { id: consultationId },
          data: {
            status: 'CANCELLED',
            cancellationReason: reason,
          },
        });

        // 2. Release the slot if one was booked
        if (consultation.slotId) {
          await tx.availabilitySlot.update({
            where: { id: consultation.slotId },
            data: { isBooked: false },
          });
        }

        // 3. Refund the payment if one exists
        if (consultation.payment) {
          await tx.payment.update({
            where: { id: consultation.payment.id },
            data: { status: 'REFUNDED' },
          });
        }

        return cancelled;
      },
      {
        maxWait: 5000,
        timeout: 10000,
      },
    );

    // 4. Fire-and-forget: send cancellation notification
    try {
      await this.notificationQueue.add(
        'booking-cancellation',
        {
          consultationId,
          patientId: userId,
          doctorId: consultation.doctorId,
          reason,
          type: 'BOOKING_CANCELLED',
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
        },
      );
    } catch (notificationError: unknown) {
      const message =
        notificationError instanceof Error
          ? notificationError.message
          : String(notificationError);
      this.logger.warn(
        `Failed to enqueue cancellation notification for consultation ${consultationId}: ${message}`,
      );
    }

    // 5. Fire-and-forget: audit log
    try {
      await this.auditQueue.add(
        'audit-entry',
        {
          userId,
          action: 'BOOKING_CANCELLED',
          resourceType: 'Consultation',
          resourceId: consultationId,
          classification: 'CONFIDENTIAL',
          requestPayload: { reason },
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
        },
      );
    } catch (auditError: unknown) {
      const message =
        auditError instanceof Error ? auditError.message : String(auditError);
      this.logger.warn(
        `Failed to enqueue cancellation audit log for consultation ${consultationId}: ${message}`,
      );
    }

    return updatedConsultation;
  }

  async getBookingDetails(
    userId: string,
    consultationId: string,
  ): Promise<ConsultationDetail> {
    const consultation = await this.prisma.consultation.findUnique({
      where: { id: consultationId },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        slotId: true,
        status: true,
        scheduledAt: true,
        startedAt: true,
        endedAt: true,
        notes: true,
        diagnosis: true,
        followUpRecommended: true,
        cancellationReason: true,
        createdAt: true,
        updatedAt: true,
        patient: {
          select: {
            id: true,
            email: true,
            profile: {
              select: {
                firstName: true,
                lastName: true,
                phone: true,
              },
            },
          },
        },
        doctor: {
          select: {
            id: true,
            specialization: true,
            consultationFee: true,
            user: {
              select: {
                profile: {
                  select: {
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
          },
        },
        slot: {
          select: {
            id: true,
            date: true,
            startTime: true,
            endTime: true,
          },
        },
        payment: {
          select: {
            id: true,
            amount: true,
            method: true,
            status: true,
            createdAt: true,
          },
        },
      },
    });

    if (!consultation) {
      throw new NotFoundException(
        `Consultation with id "${consultationId}" not found`,
      );
    }

    // Ownership check: user must be the patient or the doctor
    if (
      consultation.patientId !== userId &&
      consultation.doctorId !== userId
    ) {
      throw new ForbiddenException(
        'You do not have permission to view this booking',
      );
    }

    return consultation as ConsultationDetail;
  }

  async listMyBookings(
    userId: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedResponse<Consultation>> {
    const { page, limit, sortBy, sortOrder } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.ConsultationWhereInput = {
      patientId: userId,
    };

    const allowedSortFields: readonly string[] = [
      'scheduledAt',
      'status',
      'createdAt',
      'updatedAt',
    ];

    const resolvedSortBy = allowedSortFields.includes(sortBy ?? '')
      ? sortBy
      : 'createdAt';

    const orderBy: Prisma.ConsultationOrderByWithRelationInput = {
      [resolvedSortBy ?? 'createdAt']: sortOrder ?? 'desc',
    };

    const [consultations, total] = await Promise.all([
      this.prisma.consultation.findMany({
        where,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.consultation.count({ where }),
    ]);

    return {
      data: consultations,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async listDoctorBookings(
    doctorId: string,
    query: DoctorBookingQueryDto,
  ): Promise<PaginatedResponse<Consultation>> {
    const { page, limit, sortBy, sortOrder, status, dateFrom, dateTo } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.ConsultationWhereInput = {
      doctorId,
      ...(status !== undefined && { status }),
      ...((dateFrom || dateTo) && {
        scheduledAt: {
          ...(dateFrom && { gte: new Date(dateFrom) }),
          ...(dateTo && { lte: new Date(dateTo) }),
        },
      }),
    };

    const allowedSortFields: readonly string[] = [
      'scheduledAt',
      'status',
      'createdAt',
      'updatedAt',
    ];

    const resolvedSortBy = allowedSortFields.includes(sortBy ?? '')
      ? sortBy
      : 'createdAt';

    const orderBy: Prisma.ConsultationOrderByWithRelationInput = {
      [resolvedSortBy ?? 'createdAt']: sortOrder ?? 'desc',
    };

    const [consultations, total] = await Promise.all([
      this.prisma.consultation.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        include: {
          patient: {
            select: {
              id: true,
              email: true,
              profile: {
                select: {
                  firstName: true,
                  lastName: true,
                  phone: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.consultation.count({ where }),
    ]);

    return {
      data: consultations,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  /**
   * Validate that an availability slot exists, is not booked, is not blocked,
   * and optionally belongs to the specified doctor.
   * Returns the slot with its doctor relation for downstream use.
   */
  private async validateSlotAvailability(
    slotId: string,
    doctorId?: string,
  ): Promise<AvailabilitySlot & { doctor: { id: string; consultationFee: number } }> {
    const slot = await this.prisma.availabilitySlot.findUnique({
      where: { id: slotId },
      include: {
        doctor: {
          select: { id: true, consultationFee: true },
        },
      },
    });

    if (!slot) {
      throw new NotFoundException(
        `Availability slot with id "${slotId}" not found`,
      );
    }

    if (slot.isBooked) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" is already booked`,
      );
    }

    if (slot.isBlocked) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" is blocked`,
      );
    }

    if (doctorId !== undefined && slot.doctorId !== doctorId) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" does not belong to the specified doctor`,
      );
    }

    return slot as AvailabilitySlot & { doctor: { id: string; consultationFee: number } };
  }
}