import { Injectable, Logger, ConflictException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma, Consultation } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';

// ─── Saga Parameter Interface ──────────────────────────────────────────────────

export interface BookingSagaParams {
  patientId: string;
  doctorId: string;
  slotId: string;
  idempotencyKey: string;
  consultationFee: number;
  scheduledAt: Date;
  notes?: string;
}

// ─── Compensation function type ────────────────────────────────────────────────

type CompensationFn = () => Promise<void>;

// ─── Saga Service ──────────────────────────────────────────────────────────────

@Injectable()
export class BookingSagaService {
  private readonly logger = new Logger(BookingSagaService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('notification') private readonly notificationQueue: Queue,
    @InjectQueue('audit') private readonly auditQueue: Queue,
  ) {}

  /**
   * Execute the full booking saga with compensating transactions.
   *
   * Steps:
   *   1. RESERVE_SLOT  – mark slot as booked (optimistic lock via updatedAt)
   *   2. CREATE_CONSULTATION – create consultation record with idempotencyKey
   *   3. INITIATE_PAYMENT – create payment record (PENDING, default UPI)
   *   4. SEND_NOTIFICATION – enqueue notification job (non-critical)
   *   5. AUDIT_LOG – enqueue audit job (non-critical)
   *
   * If a critical step (1-3) fails, all previously completed steps are
   * compensated in reverse order.  Steps 4-5 are fire-and-forget; their
   * failure does not trigger compensation.
   */
  async executeBooking(params: BookingSagaParams): Promise<Consultation> {
    const compensations: CompensationFn[] = [];

    try {
      // ── Step 1: RESERVE_SLOT ──────────────────────────────────────────────
      const slot = await this.reserveSlot(params.slotId);
      compensations.push(() => this.compensateReserveSlot(params.slotId));

      // ── Step 2: CREATE_CONSULTATION ───────────────────────────────────────
      const consultation = await this.createConsultation({
        patientId: params.patientId,
        doctorId: params.doctorId,
        slotId: params.slotId,
        idempotencyKey: params.idempotencyKey,
        scheduledAt: params.scheduledAt,
        notes: params.notes,
      });
      compensations.push(() =>
        this.compensateCreateConsultation(consultation.id),
      );

      // ── Step 3: INITIATE_PAYMENT ──────────────────────────────────────────
      const payment = await this.initiatePayment({
        consultationId: consultation.id,
        patientId: params.patientId,
        amount: params.consultationFee,
        idempotencyKey: params.idempotencyKey,
      });
      compensations.push(() =>
        this.compensateInitiatePayment(payment.id),
      );

      // ── Step 4: SEND_NOTIFICATION (non-critical, async) ───────────────────
      await this.sendNotification(consultation.id, params.patientId, params.doctorId);

      // ── Step 5: AUDIT_LOG (non-critical, async) ───────────────────────────
      await this.sendAuditLog(consultation.id, params.patientId);

      return consultation;
    } catch (error: unknown) {
      this.logger.error(
        `Booking saga failed for patient=${params.patientId}, slot=${params.slotId}. Running compensations...`,
      );
      await this.runCompensations(compensations);
      throw error;
    }
  }

  // ─── Saga Steps (private) ──────────────────────────────────────────────────

  /**
   * Step 1: Mark the availability slot as booked using an optimistic lock.
   * If another concurrent request already booked this slot, the update
   * will affect 0 rows and we throw a ConflictException.
   */
  private async reserveSlot(slotId: string): Promise<Prisma.AvailabilitySlotGetPayload<{}>> {
    // Fetch current slot state for the optimistic lock
    const slotBefore = await this.prisma.availabilitySlot.findUnique({
      where: { id: slotId },
    });

    if (!slotBefore) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" does not exist`,
      );
    }

    if (slotBefore.isBooked) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" is already booked`,
      );
    }

    if (slotBefore.isBlocked) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" is blocked`,
      );
    }

    // Optimistic lock: only update if updatedAt has not changed
    const updated = await this.prisma.availabilitySlot.updateMany({
      where: {
        id: slotId,
        isBooked: false,
        updatedAt: slotBefore.updatedAt,
      },
      data: { isBooked: true },
    });

    if (updated.count === 0) {
      throw new ConflictException(
        `Availability slot with id "${slotId}" was modified by another transaction. Please retry.`,
      );
    }

    // Fetch the updated slot for return
    const slotAfter = await this.prisma.availabilitySlot.findUniqueOrThrow({
      where: { id: slotId },
    });

    return slotAfter;
  }

  /**
   * Step 2: Create a consultation record linked to the patient, doctor, and slot.
   */
  private async createConsultation(params: {
    patientId: string;
    doctorId: string;
    slotId: string;
    idempotencyKey: string;
    scheduledAt: Date;
    notes?: string;
  }): Promise<Consultation> {
    try {
      const consultation = await this.prisma.consultation.create({
        data: {
          patientId: params.patientId,
          doctorId: params.doctorId,
          slotId: params.slotId,
          idempotencyKey: params.idempotencyKey,
          scheduledAt: params.scheduledAt,
          notes: params.notes,
          status: 'SCHEDULED',
        },
      });
      return consultation;
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `A consultation already exists with this idempotency key. Duplicate request.`,
        );
      }
      throw error;
    }
  }

  /**
   * Step 3: Create a PENDING payment record for the consultation.
   */
  private async initiatePayment(params: {
    consultationId: string;
    patientId: string;
    amount: number;
    idempotencyKey: string;
  }): Promise<Prisma.PaymentGetPayload<{}>> {
    try {
      const payment = await this.prisma.payment.create({
        data: {
          consultationId: params.consultationId,
          patientId: params.patientId,
          amount: params.amount,
          method: 'UPI',
          status: 'PENDING',
          idempotencyKey: params.idempotencyKey,
        },
      });
      return payment;
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `A payment already exists with this idempotency key. Duplicate request.`,
        );
      }
      throw error;
    }
  }

  /**
   * Step 4: Enqueue a notification job. Non-critical — failures are logged but
   * do not trigger compensation.
   */
  private async sendNotification(
    consultationId: string,
    patientId: string,
    doctorId: string,
  ): Promise<void> {
    try {
      await this.notificationQueue.add(
        'booking-confirmation',
        {
          consultationId,
          patientId,
          doctorId,
          type: 'BOOKING_CONFIRMATION',
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 100,
          removeOnFail: 5000,
        },
      );
    } catch (notificationError: unknown) {
      const message =
        notificationError instanceof Error
          ? notificationError.message
          : String(notificationError);
      this.logger.warn(
        `Non-critical: Failed to enqueue notification for consultation ${consultationId}: ${message}`,
      );
      // Intentionally swallow — non-critical
    }
  }

  /**
   * Step 5: Enqueue an audit log job. Non-critical — failures are logged but
   * do not trigger compensation.
   */
  private async sendAuditLog(
    consultationId: string,
    userId: string,
  ): Promise<void> {
    try {
      await this.auditQueue.add(
        'audit-entry',
        {
          userId,
          action: 'BOOKING_CREATED',
          resourceType: 'Consultation',
          resourceId: consultationId,
          classification: 'CONFIDENTIAL',
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 100,
          removeOnFail: 5000,
        },
      );
    } catch (auditError: unknown) {
      const message =
        auditError instanceof Error ? auditError.message : String(auditError);
      this.logger.warn(
        `Non-critical: Failed to enqueue audit log for consultation ${consultationId}: ${message}`,
      );
      // Intentionally swallow — non-critical
    }
  }

  // ─── Compensations (private) ──────────────────────────────────────────────

  /**
   * Compensate RESERVE_SLOT: Unmark the slot so it becomes available again.
   */
  private async compensateReserveSlot(slotId: string): Promise<void> {
    try {
      await this.prisma.availabilitySlot.update({
        where: { id: slotId },
        data: { isBooked: false },
      });
      this.logger.log(`Compensated RESERVE_SLOT for slot ${slotId}`);
    } catch (compensationError: unknown) {
      const message =
        compensationError instanceof Error
          ? compensationError.message
          : String(compensationError);
      this.logger.error(
        `COMPENSATION FAILED for RESERVE_SLOT (slot ${slotId}): ${message}`,
      );
    }
  }

  /**
   * Compensate CREATE_CONSULTATION: Delete the consultation record.
   */
  private async compensateCreateConsultation(
    consultationId: string,
  ): Promise<void> {
    try {
      await this.prisma.consultation.delete({
        where: { id: consultationId },
      });
      this.logger.log(
        `Compensated CREATE_CONSULTATION for consultation ${consultationId}`,
      );
    } catch (compensationError: unknown) {
      const message =
        compensationError instanceof Error
          ? compensationError.message
          : String(compensationError);
      this.logger.error(
        `COMPENSATION FAILED for CREATE_CONSULTATION (consultation ${consultationId}): ${message}`,
      );
    }
  }

  /**
   * Compensate INITIATE_PAYMENT: Mark the payment record as FAILED.
   * We do NOT delete the payment — it serves as a record of the failed transaction.
   */
  private async compensateInitiatePayment(paymentId: string): Promise<void> {
    try {
      await this.prisma.payment.update({
        where: { id: paymentId },
        data: { status: 'FAILED' },
      });
      this.logger.log(
        `Compensated INITIATE_PAYMENT for payment ${paymentId} → status set to FAILED`,
      );
    } catch (compensationError: unknown) {
      const message =
        compensationError instanceof Error
          ? compensationError.message
          : String(compensationError);
      this.logger.error(
        `COMPENSATION FAILED for INITIATE_PAYMENT (payment ${paymentId}): ${message}`,
      );
    }
  }

  // ─── Compensation Runner ──────────────────────────────────────────────────

  /**
   * Run all registered compensation functions in reverse order.
   * Each compensation is executed independently — a failure in one does
   * not prevent the others from running.
   */
  private async runCompensations(
    compensations: CompensationFn[],
  ): Promise<void> {
    // Reverse so we undo in LIFO order (most recent step first)
    const reversed = [...compensations].reverse();

    for (const compensate of reversed) {
      try {
        await compensate();
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Unexpected compensation error: ${message}`,
        );
      }
    }
  }
}