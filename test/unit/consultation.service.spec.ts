import { Test, TestingModule } from '@nestjs/testing';
import {
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ConsultationStatus } from '@prisma/client';
import { ConsultationService } from '@/consultation/consultation.service';
import { PrismaService } from '@/prisma/prisma.service';
import { EndConsultationDto } from '@/consultation/dto/end-consultation.dto';
import { createMockPrismaService, createMockQueue, createTestConsultation, createTestDoctor, createTestUser } from '../../helpers/test-utils';

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('ConsultationService', () => {
  let service: ConsultationService;
  let prisma: Record<string, jest.Mock>;
  let auditQueue: { add: jest.Mock; name: string };

  const doctorUserId = '01HXYZDOCTUSER00000001';
  const otherDoctorUserId = '01HXYZDOCTUSER00000002';
  const doctorRecordId = '01HXYZDOCT000000000000001';
  const patientId = '01HXYZUSER000000000000001';
  const consultationId = '01HXYZCONS000000000000001';

  const scheduledConsultation = createTestConsultation({
    id: consultationId,
    patientId,
    doctorId: doctorRecordId,
    status: 'SCHEDULED',
  });

  const inProgressConsultation = createTestConsultation({
    id: consultationId,
    patientId,
    doctorId: doctorRecordId,
    status: 'IN_PROGRESS',
    startedAt: new Date(),
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma = createMockPrismaService();
    auditQueue = createMockQueue();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConsultationService,
        { provide: PrismaService, useValue: prisma },
        { provide: 'BullMQ:audit', useValue: auditQueue },
      ],
    }).compile();

    service = module.get<ConsultationService>(ConsultationService);
  });

  // ─── startConsultation Tests ──────────────────────────────────────────────────

  describe('startConsultation', () => {
    it('should start a SCHEDULED consultation successfully', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...scheduledConsultation,
        doctor: { userId: doctorUserId },
      });
      prisma.consultation.update.mockResolvedValue({
        ...inProgressConsultation,
        status: 'IN_PROGRESS',
        startedAt: expect.any(Date),
      });

      const result = await service.startConsultation(doctorUserId, consultationId);

      expect(prisma.consultation.update).toHaveBeenCalledWith({
        where: { id: consultationId },
        data: {
          status: ConsultationStatus.IN_PROGRESS,
          startedAt: expect.any(Date),
        },
      });
      expect(result.status).toBe('IN_PROGRESS');
      expect(auditQueue.add).toHaveBeenCalledWith(
        'audit-entry',
        expect.objectContaining({
          userId: doctorUserId,
          action: 'UPDATE',
          resourceType: 'Consultation',
          resourceId: consultationId,
        }),
        expect.any(Object),
      );
    });

    it('should throw NotFoundException when consultation not found', async () => {
      prisma.consultation.findUnique.mockResolvedValue(null);

      await expect(service.startConsultation(doctorUserId, 'nonexistent-id'))
        .rejects.toThrow(NotFoundException);
      await expect(service.startConsultation(doctorUserId, 'nonexistent-id'))
        .rejects.toThrow('not found');
    });

    it('should throw ForbiddenException when doctor does not own the consultation', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...scheduledConsultation,
        doctor: { userId: otherDoctorUserId },
      });

      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow(ForbiddenException);
      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow('You do not own this consultation');
    });

    it('should throw ConflictException when consultation is IN_PROGRESS', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        doctor: { userId: doctorUserId },
      });

      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow(ConflictException);
      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow('Only SCHEDULED consultations can be started');
    });

    it('should throw ConflictException when consultation is COMPLETED', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...createTestConsultation({ id: consultationId, status: 'COMPLETED', endedAt: new Date() }),
        doctor: { userId: doctorUserId },
      });

      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException when consultation is CANCELLED', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...createTestConsultation({ id: consultationId, status: 'CANCELLED', cancellationReason: 'Patient cancelled' }),
        doctor: { userId: doctorUserId },
      });

      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException when consultation is NO_SHOW', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...createTestConsultation({ id: consultationId, status: 'NO_SHOW' }),
        doctor: { userId: doctorUserId },
      });

      await expect(service.startConsultation(doctorUserId, consultationId))
        .rejects.toThrow(ConflictException);
    });

    it('should continue even if audit queue enqueue fails', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...scheduledConsultation,
        doctor: { userId: doctorUserId },
      });
      prisma.consultation.update.mockResolvedValue({
        ...inProgressConsultation,
        status: 'IN_PROGRESS',
      });
      auditQueue.add.mockRejectedValue(new Error('Redis down'));

      const result = await service.startConsultation(doctorUserId, consultationId);

      expect(result.status).toBe('IN_PROGRESS');
    });
  });

  // ─── endConsultation Tests ───────────────────────────────────────────────────

  describe('endConsultation', () => {
    const endDto: EndConsultationDto = {
      diagnosis: 'Acute upper respiratory tract infection',
      notes: 'Patient advised to rest',
      followUpRecommended: true,
    };

    it('should end an IN_PROGRESS consultation successfully', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        doctor: { userId: doctorUserId },
      });
      const completedConsultation = {
        ...inProgressConsultation,
        status: 'COMPLETED',
        endedAt: expect.any(Date),
        diagnosis: endDto.diagnosis,
        notes: endDto.notes,
        followUpRecommended: endDto.followUpRecommended,
      };
      prisma.consultation.update.mockResolvedValue(completedConsultation);

      const result = await service.endConsultation(doctorUserId, consultationId, endDto);

      expect(prisma.consultation.update).toHaveBeenCalledWith({
        where: { id: consultationId },
        data: {
          status: ConsultationStatus.COMPLETED,
          endedAt: expect.any(Date),
          diagnosis: endDto.diagnosis,
          notes: endDto.notes,
          followUpRecommended: endDto.followUpRecommended,
        },
      });
      expect(result.status).toBe('COMPLETED');
    });

    it('should throw NotFoundException when consultation not found', async () => {
      prisma.consultation.findUnique.mockResolvedValue(null);

      await expect(service.endConsultation(doctorUserId, 'nonexistent-id', endDto))
        .rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when doctor does not own the consultation', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        doctor: { userId: otherDoctorUserId },
      });

      await expect(service.endConsultation(doctorUserId, consultationId, endDto))
        .rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException when consultation is SCHEDULED (not IN_PROGRESS)', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...scheduledConsultation,
        doctor: { userId: doctorUserId },
      });

      await expect(service.endConsultation(doctorUserId, consultationId, endDto))
        .rejects.toThrow(ConflictException);
      await expect(service.endConsultation(doctorUserId, consultationId, endDto))
        .rejects.toThrow('Only IN_PROGRESS consultations can be ended');
    });

    it('should throw ConflictException when consultation is already COMPLETED', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...createTestConsultation({ id: consultationId, status: 'COMPLETED', endedAt: new Date() }),
        doctor: { userId: doctorUserId },
      });

      await expect(service.endConsultation(doctorUserId, consultationId, endDto))
        .rejects.toThrow(ConflictException);
    });

    it('should handle optional fields in EndConsultationDto (all undefined)', async () => {
      const emptyDto: EndConsultationDto = {};
      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        doctor: { userId: doctorUserId },
      });
      prisma.consultation.update.mockResolvedValue({
        ...inProgressConsultation,
        status: 'COMPLETED',
        endedAt: expect.any(Date),
        diagnosis: null,
        notes: null,
        followUpRecommended: false,
      });

      const result = await service.endConsultation(doctorUserId, consultationId, emptyDto);

      expect(result.status).toBe('COMPLETED');
      const updateCall = prisma.consultation.update.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(updateCall.data.diagnosis).toBeNull();
      expect(updateCall.data.notes).toBeNull();
      expect(updateCall.data.followUpRecommended).toBe(false);
    });

    it('should enqueue audit log with correct payload', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        doctor: { userId: doctorUserId },
      });
      prisma.consultation.update.mockResolvedValue({
        ...inProgressConsultation,
        status: 'COMPLETED',
        endedAt: new Date(),
      });

      await service.endConsultation(doctorUserId, consultationId, endDto);

      expect(auditQueue.add).toHaveBeenCalledWith(
        'audit-entry',
        expect.objectContaining({
          action: 'UPDATE',
          resourceType: 'Consultation',
          resourceId: consultationId,
          requestPayload: expect.objectContaining({
            action: 'END_CONSULTATION',
            consultationId,
            diagnosis: endDto.diagnosis,
            followUpRecommended: endDto.followUpRecommended,
          }),
        }),
        expect.any(Object),
      );
    });

    it('should continue even if audit queue fails', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        doctor: { userId: doctorUserId },
      });
      prisma.consultation.update.mockResolvedValue({
        ...inProgressConsultation,
        status: 'COMPLETED',
        endedAt: new Date(),
      });
      auditQueue.add.mockRejectedValue(new Error('Queue error'));

      const result = await service.endConsultation(doctorUserId, consultationId, endDto);

      expect(result.status).toBe('COMPLETED');
    });
  });

  // ─── markNoShow Tests ───────────────────────────────────────────────────────

  describe('markNoShow', () => {
    it('should mark a SCHEDULED consultation as NO_SHOW', async () => {
      prisma.consultation.findUnique.mockResolvedValue(scheduledConsultation);
      prisma.consultation.update.mockResolvedValue({
        ...scheduledConsultation,
        status: 'NO_SHOW',
      });

      const result = await service.markNoShow(consultationId);

      expect(result.status).toBe('NO_SHOW');
      expect(prisma.consultation.update).toHaveBeenCalledWith({
        where: { id: consultationId },
        data: { status: ConsultationStatus.NO_SHOW },
      });
    });

    it('should throw NotFoundException when consultation not found', async () => {
      prisma.consultation.findUnique.mockResolvedValue(null);

      await expect(service.markNoShow('nonexistent-id'))
        .rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException when consultation is IN_PROGRESS', async () => {
      prisma.consultation.findUnique.mockResolvedValue(inProgressConsultation);

      await expect(service.markNoShow(consultationId))
        .rejects.toThrow(ConflictException);
      await expect(service.markNoShow(consultationId))
        .rejects.toThrow('Only SCHEDULED consultations can be marked as no-show');
    });

    it('should throw ConflictException when consultation is already COMPLETED', async () => {
      prisma.consultation.findUnique.mockResolvedValue(
        createTestConsultation({ id: consultationId, status: 'COMPLETED' }),
      );

      await expect(service.markNoShow(consultationId))
        .rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException when consultation is already CANCELLED', async () => {
      prisma.consultation.findUnique.mockResolvedValue(
        createTestConsultation({ id: consultationId, status: 'CANCELLED' }),
      );

      await expect(service.markNoShow(consultationId))
        .rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException when consultation is already NO_SHOW', async () => {
      prisma.consultation.findUnique.mockResolvedValue(
        createTestConsultation({ id: consultationId, status: 'NO_SHOW' }),
      );

      await expect(service.markNoShow(consultationId))
        .rejects.toThrow(ConflictException);
    });
  });
});