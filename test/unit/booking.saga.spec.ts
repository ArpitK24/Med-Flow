import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BookingSagaService } from '@/booking/booking.saga';
import { PrismaService } from '@/prisma/prisma.service';
import { createMockPrismaService, createMockQueue, createTestSlot, createTestConsultation, createTestPayment } from '../../helpers/test-utils';
import type { BookingSagaParams } from '@/booking/booking.saga';

// ─── Helpers ─────────────────────────────────────────────────────────────────────

function createSagaParams(overrides: Partial<BookingSagaParams> = {}): BookingSagaParams {
  return {
    patientId: '01HXYZUSER000000000000001',
    doctorId: '01HXYZDOCT000000000000001',
    slotId: '01HXYSLOT000000000000001',
    idempotencyKey: 'idem_test_unique_key_001',
    consultationFee: 50000,
    scheduledAt: new Date('2025-07-01T10:00:00.000Z'),
    notes: 'Recurring headache',
    ...overrides,
  };
}

const SLOT_DATE = new Date('2025-07-01');
const SLOT_START = new Date('2025-07-01T10:00:00.000Z');
const SLOT_END = new Date('2025-07-01T10:30:00.000Z');

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('BookingSagaService', () => {
  let service: BookingSagaService;
  let prisma: Record<string, jest.Mock>;
  let notificationQueue: { add: jest.Mock; name: string };
  let auditQueue: { add: jest.Mock; name: string };

  const baseSlot = createTestSlot({
    id: '01HXYSLOT000000000000001',
    doctorId: '01HXYZDOCT000000000000001',
    date: SLOT_DATE,
    startTime: SLOT_START,
    endTime: SLOT_END,
    isBooked: false,
  });

  const baseConsultation = createTestConsultation({
    id: '01HXYZCONS000000000000001',
    patientId: '01HXYZUSER000000000000001',
    doctorId: '01HXYZDOCT000000000000001',
    slotId: '01HXYSLOT000000000000001',
    idempotencyKey: 'idem_test_unique_key_001',
    scheduledAt: SLOT_START,
    status: 'SCHEDULED',
  });

  const basePayment = createTestPayment({
    id: '01HXYPAYM000000000000001',
    consultationId: '01HXYZCONS000000000000001',
    patientId: '01HXYZUSER000000000000001',
    amount: 50000,
    status: 'PENDING',
    idempotencyKey: 'idem_test_unique_key_001',
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma = createMockPrismaService();
    notificationQueue = createMockQueue();
    auditQueue = createMockQueue();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingSagaService,
        { provide: PrismaService, useValue: prisma },
        { provide: 'BullMQ:notification', useValue: notificationQueue },
        { provide: 'BullMQ:audit', useValue: auditQueue },
      ],
    }).compile();

    service = module.get<BookingSagaService>(BookingSagaService);
  });

  // ─── Successful Flow ──────────────────────────────────────────────────────────

  describe('executeBooking - successful flow (all 5 steps)', () => {
    it('should complete all 5 saga steps and return consultation', async () => {
      // Step 1: reserveSlot
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });

      // Step 2: createConsultation
      prisma.consultation.create.mockResolvedValue(baseConsultation);

      // Step 3: initiatePayment
      prisma.payment.create.mockResolvedValue(basePayment);

      // Steps 4-5: queues
      notificationQueue.add.mockResolvedValue({ id: 'notif-job-1' });
      auditQueue.add.mockResolvedValue({ id: 'audit-job-1' });

      const result = await service.executeBooking(createSagaParams());

      // Verify all steps were called
      expect(prisma.availabilitySlot.findUnique).toHaveBeenCalledWith({ where: { id: '01HXYSLOT000000000000001' } });
      expect(prisma.availabilitySlot.updateMany).toHaveBeenCalledWith({
        where: { id: '01HXYSLOT000000000000001', isBooked: false, updatedAt: baseSlot.updatedAt },
        data: { isBooked: true },
      });
      expect(prisma.consultation.create).toHaveBeenCalledWith({
        data: {
          patientId: '01HXYZUSER000000000000001',
          doctorId: '01HXYZDOCT000000000000001',
          slotId: '01HXYSLOT000000000000001',
          idempotencyKey: 'idem_test_unique_key_001',
          scheduledAt: expect.any(Date),
          notes: 'Recurring headache',
          status: 'SCHEDULED',
        },
      });
      expect(prisma.payment.create).toHaveBeenCalledWith({
        data: {
          consultationId: '01HXYZCONS000000000000001',
          patientId: '01HXYZUSER000000000000001',
          amount: 50000,
          method: 'UPI',
          status: 'PENDING',
          idempotencyKey: 'idem_test_unique_key_001',
        },
      });
      expect(notificationQueue.add).toHaveBeenCalledWith('booking-confirmation', expect.objectContaining({
        consultationId: '01HXYZCONS000000000000001',
        patientId: '01HXYZUSER000000000000001',
        doctorId: '01HXYZDOCT000000000000001',
        type: 'BOOKING_CONFIRMATION',
      }), expect.any(Object));
      expect(auditQueue.add).toHaveBeenCalledWith('audit-entry', expect.objectContaining({
        userId: '01HXYZUSER000000000000001',
        action: 'BOOKING_CREATED',
        resourceType: 'Consultation',
        resourceId: '01HXYZCONS000000000000001',
      }), expect.any(Object));

      expect(result).toEqual(baseConsultation);
    });

    it('should not run any compensations on success', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);
      prisma.payment.create.mockResolvedValue(basePayment);
      notificationQueue.add.mockResolvedValue({ id: 'notif-job-1' });
      auditQueue.add.mockResolvedValue({ id: 'audit-job-1' });

      await service.executeBooking(createSagaParams());

      // No compensation calls should be made
      expect(prisma.availabilitySlot.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { isBooked: false } }),
      );
      expect(prisma.consultation.delete).not.toHaveBeenCalled();
      expect(prisma.payment.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: 'FAILED' } }),
      );
    });
  });

  // ─── Slot Reservation Failure ────────────────────────────────────────────────

  describe('executeBooking - slot reservation failure', () => {
    it('should throw ConflictException when slot is already booked', async () => {
      const bookedSlot = { ...baseSlot, isBooked: true };
      prisma.availabilitySlot.findUnique.mockResolvedValue(bookedSlot);

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow(ConflictException);
      await expect(service.executeBooking(params)).rejects.toThrow('already booked');

      // No compensation needed — slot was never reserved
      expect(prisma.availabilitySlot.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { isBooked: false } }),
      );
      expect(prisma.consultation.create).not.toHaveBeenCalled();
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when slot is blocked', async () => {
      const blockedSlot = { ...baseSlot, isBlocked: true };
      prisma.availabilitySlot.findUnique.mockResolvedValue(blockedSlot);

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow(ConflictException);
      await expect(service.executeBooking(params)).rejects.toThrow('blocked');

      expect(prisma.consultation.create).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when slot does not exist', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(null);

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow(ConflictException);
      await expect(service.executeBooking(params)).rejects.toThrow('does not exist');
    });

    it('should throw ConflictException and compensate when optimistic lock fails (concurrent update)', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 0 });

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow(ConflictException);
      await expect(service.executeBooking(params)).rejects.toThrow('modified by another transaction');

      // Slot was never actually booked (optimistic lock failed), so no compensation
      expect(prisma.availabilitySlot.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { isBooked: false } }),
      );
    });
  });

  // ─── Consultation Creation Failure ───────────────────────────────────────────

  describe('executeBooking - consultation creation failure', () => {
    it('should compensate (release slot) when consultation creation fails with idempotency conflict', async () => {
      // Step 1 succeeds
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });

      // Step 2 fails with P2002
      const prismaError = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '5.22.0',
      });
      prisma.consultation.create.mockRejectedValue(prismaError);

      // Compensation: release slot
      prisma.availabilitySlot.update.mockResolvedValue({ ...baseSlot, isBooked: false });

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow(ConflictException);
      await expect(service.executeBooking(params)).rejects.toThrow('idempotency key');

      // Verify compensation ran: slot should be released
      expect(prisma.availabilitySlot.update).toHaveBeenCalledWith({
        where: { id: '01HXYSLOT000000000000001' },
        data: { isBooked: false },
      });

      // Payment should NOT have been attempted
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('should release slot when consultation creation fails with non-idempotency error', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockRejectedValue(new Error('Database connection lost'));
      prisma.availabilitySlot.update.mockResolvedValue({ ...baseSlot, isBooked: false });

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow('Database connection lost');

      expect(prisma.availabilitySlot.update).toHaveBeenCalledWith({
        where: { id: '01HXYSLOT000000000000001' },
        data: { isBooked: false },
      });
    });
  });

  // ─── Payment Creation Failure ────────────────────────────────────────────────

  describe('executeBooking - payment creation failure', () => {
    it('should compensate in LIFO order: compensate payment (no-op), delete consultation, release slot', async () => {
      // Steps 1-2 succeed
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);

      // Step 3 fails
      prisma.payment.create.mockRejectedValue(new Error('Payment gateway timeout'));

      // Compensations
      prisma.availabilitySlot.update.mockResolvedValue({ ...baseSlot, isBooked: false });
      prisma.consultation.delete.mockResolvedValue(baseConsultation);

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow('Payment gateway timeout');

      // LIFO compensation: payment compensation (mark FAILED), then consultation (delete), then slot (release)
      // Step 3 failed before creating payment, so no payment compensation registered
      // Step 2 compensation: delete consultation
      expect(prisma.consultation.delete).toHaveBeenCalledWith({
        where: { id: '01HXYZCONS000000000000001' },
      });
      // Step 1 compensation: release slot
      expect(prisma.availabilitySlot.update).toHaveBeenCalledWith({
        where: { id: '01HXYSLOT000000000000001' },
        data: { isBooked: false },
      });
    });

    it('should compensate payment when payment creation fails with idempotency conflict', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);

      const prismaError = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '5.22.0',
      });
      prisma.payment.create.mockRejectedValue(prismaError);

      prisma.availabilitySlot.update.mockResolvedValue({ ...baseSlot, isBooked: false });
      prisma.consultation.delete.mockResolvedValue(baseConsultation);

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow(ConflictException);
      await expect(service.executeBooking(params)).rejects.toThrow('idempotency key');

      // Verify compensations ran
      expect(prisma.consultation.delete).toHaveBeenCalledWith({
        where: { id: '01HXYZCONS000000000000001' },
      });
      expect(prisma.availabilitySlot.update).toHaveBeenCalledWith({
        where: { id: '01HXYSLOT000000000000001' },
        data: { isBooked: false },
      });
    });
  });

  // ─── Notification/Audit Failure (Non-critical) ───────────────────────────────

  describe('executeBooking - non-critical step failures', () => {
    it('should succeed even when notification queue fails', async () => {
      // Steps 1-3 succeed
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);
      prisma.payment.create.mockResolvedValue(basePayment);

      // Step 4 fails (non-critical)
      notificationQueue.add.mockRejectedValue(new Error('Redis connection lost'));
      // Step 5 succeeds
      auditQueue.add.mockResolvedValue({ id: 'audit-job-1' });

      const result = await service.executeBooking(createSagaParams());

      // Should still succeed and return consultation
      expect(result).toEqual(baseConsultation);

      // No compensations should run
      expect(prisma.consultation.delete).not.toHaveBeenCalled();
      expect(prisma.availabilitySlot.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { isBooked: false } }),
      );
    });

    it('should succeed even when audit queue fails', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);
      prisma.payment.create.mockResolvedValue(basePayment);
      notificationQueue.add.mockResolvedValue({ id: 'notif-job-1' });
      auditQueue.add.mockRejectedValue(new Error('Queue full'));

      const result = await service.executeBooking(createSagaParams());

      expect(result).toEqual(baseConsultation);
      expect(prisma.consultation.delete).not.toHaveBeenCalled();
    });

    it('should succeed even when both notification and audit queues fail', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);
      prisma.payment.create.mockResolvedValue(basePayment);
      notificationQueue.add.mockRejectedValue(new Error('Redis down'));
      auditQueue.add.mockRejectedValue(new Error('Queue down'));

      const result = await service.executeBooking(createSagaParams());

      expect(result).toEqual(baseConsultation);
      expect(prisma.consultation.delete).not.toHaveBeenCalled();
      expect(prisma.availabilitySlot.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { isBooked: false } }),
      );
    });
  });

  // ─── Compensation Order Verification ─────────────────────────────────────────

  describe('executeBooking - compensation LIFO order', () => {
    it('should run compensations in reverse order (LIFO) when step 3 fails', async () => {
      const callOrder: string[] = [];

      // Steps 1-2 succeed
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);

      // Step 3 fails
      prisma.payment.create.mockRejectedValue(new Error('Payment failed'));

      // Track compensation call order
      prisma.consultation.delete.mockImplementation(async () => {
        callOrder.push('compensateConsultation');
        return baseConsultation;
      });
      prisma.availabilitySlot.update.mockImplementation(async () => {
        callOrder.push('compensateSlot');
        return { ...baseSlot, isBooked: false };
      });

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow('Payment failed');

      // LIFO: consultation compensation (step 2) should run before slot (step 1)
      expect(callOrder).toEqual(['compensateConsultation', 'compensateSlot']);
    });
  });

  // ─── Notes Optional ──────────────────────────────────────────────────────────

  describe('executeBooking - edge cases', () => {
    it('should handle missing notes parameter gracefully', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue({ ...baseConsultation, notes: null });
      prisma.payment.create.mockResolvedValue(basePayment);
      notificationQueue.add.mockResolvedValue({ id: 'notif-job-1' });
      auditQueue.add.mockResolvedValue({ id: 'audit-job-1' });

      const params = createSagaParams({ notes: undefined });
      const result = await service.executeBooking(params);

      expect(result).toBeDefined();
      const createCall = prisma.consultation.create.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(createCall.data.notes).toBeUndefined();
    });

    it('should handle compensation failure gracefully (does not prevent other compensations)', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(baseSlot);
      prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
      prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...baseSlot, isBooked: true });
      prisma.consultation.create.mockResolvedValue(baseConsultation);
      prisma.payment.create.mockRejectedValue(new Error('Payment failed'));

      // Consultation delete fails (compensation failure)
      prisma.consultation.delete.mockRejectedValue(new Error('DB error during compensation'));
      // Slot release still succeeds
      prisma.availabilitySlot.update.mockResolvedValue({ ...baseSlot, isBooked: false });

      const params = createSagaParams();
      await expect(service.executeBooking(params)).rejects.toThrow('Payment failed');

      // Slot compensation should still have been attempted despite consultation compensation failure
      expect(prisma.availabilitySlot.update).toHaveBeenCalledWith({
        where: { id: '01HXYSLOT000000000000001' },
        data: { isBooked: false },
      });
    });
  });
});