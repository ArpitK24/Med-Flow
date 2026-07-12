import { Test, TestingModule } from '@nestjs/testing';
import {
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { ConsultationStatus, Prescription } from '@prisma/client';
import { PrescriptionService } from '@/prescription/prescription.service';
import { PrismaService } from '@/prisma/prisma.service';
import { createMockPrismaService, createMockQueue, createTestConsultation, createTestPrescription } from '../../helpers/test-utils';
import { CreatePrescriptionDto } from '@/prescription/dto/create-prescription.dto';
import { UpdatePrescriptionDto } from '@/prescription/dto/update-prescription.dto';
import { MedicationDto } from '@/prescription/dto/medication.dto';

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('PrescriptionService', () => {
  let service: PrescriptionService;
  let prisma: Record<string, jest.Mock>;
  let auditQueue: { add: jest.Mock; name: string };

  const doctorId = '01HXYZUSER000000000000002';
  const otherDoctorId = '01HXYZUSER000000000000003';
  const patientId = '01HXYZUSER000000000000001';
  const consultationId = '01HXYZCONS000000000000001';
  const prescriptionId = '01HXYPREX000000000000001';

  const completedConsultation = createTestConsultation({
    id: consultationId,
    patientId,
    doctorId: '01HXYZDOCT000000000000001',
    status: 'COMPLETED',
    endedAt: new Date(),
  });

  const scheduledConsultation = createTestConsultation({
    id: consultationId,
    patientId,
    doctorId: '01HXYZDOCT000000000000001',
    status: 'SCHEDULED',
  });

  const validMedications: MedicationDto[] = [
    { name: 'Paracetamol', dosage: '500mg', frequency: 'Twice daily', duration: '7 days' },
    { name: 'Amoxicillin', dosage: '250mg', frequency: 'Three times daily', duration: '5 days', instructions: 'Take after meals' },
  ];

  const validCreateDto: CreatePrescriptionDto = {
    consultationId,
    medications: validMedications,
    notes: 'Complete the full course',
  };

  const existingPrescription = createTestPrescription({
    id: prescriptionId,
    consultationId,
    doctorId,
    patientId,
    medications: validMedications,
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma = createMockPrismaService();
    auditQueue = createMockQueue();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PrescriptionService,
        { provide: PrismaService, useValue: prisma },
        { provide: 'BullMQ:audit', useValue: auditQueue },
      ],
    }).compile();

    service = module.get<PrescriptionService>(PrescriptionService);
  });

  // ─── createPrescription Tests ─────────────────────────────────────────────────

  describe('createPrescription', () => {
    it('should create a prescription for a COMPLETED consultation', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);
      prisma.prescription.create.mockResolvedValue(existingPrescription);

      const result = await service.createPrescription(doctorId, consultationId, validCreateDto);

      expect(result).toEqual(existingPrescription);
      expect(prisma.prescription.create).toHaveBeenCalledWith({
        data: {
          consultationId,
          doctorId,
          patientId,
          medications: validMedications,
          notes: 'Complete the full course',
        },
      });
    });

    it('should throw NotFoundException when consultation not found', async () => {
      prisma.consultation.findUnique.mockResolvedValue(null);

      await expect(service.createPrescription(doctorId, 'nonexistent-id', validCreateDto))
        .rejects.toThrow(NotFoundException);
      await expect(service.createPrescription(doctorId, 'nonexistent-id', validCreateDto))
        .rejects.toThrow('not found');
    });

    it('should throw ConflictException when consultation is not COMPLETED', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...scheduledConsultation,
        doctor: { userId: doctorId },
      });

      await expect(service.createPrescription(doctorId, consultationId, validCreateDto))
        .rejects.toThrow(ConflictException);
      await expect(service.createPrescription(doctorId, consultationId, validCreateDto))
        .rejects.toThrow('Only COMPLETED consultations can have prescriptions');
    });

    it('should throw ConflictException for IN_PROGRESS consultation', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...createTestConsultation({ id: consultationId, status: 'IN_PROGRESS' }),
        doctor: { userId: doctorId },
      });

      await expect(service.createPrescription(doctorId, consultationId, validCreateDto))
        .rejects.toThrow(ConflictException);
    });

    it('should throw ForbiddenException when doctor does not own the consultation', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: otherDoctorId },
      });

      await expect(service.createPrescription(doctorId, consultationId, validCreateDto))
        .rejects.toThrow(ForbiddenException);
      await expect(service.createPrescription(doctorId, consultationId, validCreateDto))
        .rejects.toThrow('You do not own this consultation');
    });

    it('should return existing prescription on idempotent duplicate (same consultationId)', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(existingPrescription);

      const result = await service.createPrescription(doctorId, consultationId, validCreateDto);

      expect(result).toEqual(existingPrescription);
      expect(prisma.prescription.create).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when medications array is empty', async () => {
      const emptyDto: CreatePrescriptionDto = {
        consultationId,
        medications: [],
        notes: 'No medications',
      };

      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);

      await expect(service.createPrescription(doctorId, consultationId, emptyDto))
        .rejects.toThrow(BadRequestException);
      await expect(service.createPrescription(doctorId, consultationId, emptyDto))
        .rejects.toThrow('At least one medication is required');
    });

    it('should throw BadRequestException for medication with missing name', async () => {
      const invalidMed: MedicationDto = { name: '', dosage: '500mg', frequency: 'Twice daily', duration: '7 days' };
      const invalidDto: CreatePrescriptionDto = { consultationId, medications: [invalidMed] };

      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);

      await expect(service.createPrescription(doctorId, consultationId, invalidDto))
        .rejects.toThrow(BadRequestException);
      await expect(service.createPrescription(doctorId, consultationId, invalidDto))
        .rejects.toThrow('Medication at index 0: "name" is required');
    });

    it('should throw BadRequestException for medication with missing dosage', async () => {
      const invalidMed: MedicationDto = { name: 'Aspirin', dosage: '', frequency: 'Once daily', duration: '3 days' };
      const invalidDto: CreatePrescriptionDto = { consultationId, medications: [invalidMed] };

      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);

      await expect(service.createPrescription(doctorId, consultationId, invalidDto))
        .rejects.toThrow(BadRequestException);
      await expect(service.createPrescription(doctorId, consultationId, invalidDto))
        .rejects.toThrow('"dosage" is required');
    });

    it('should throw BadRequestException for medication with missing frequency', async () => {
      const invalidMed: MedicationDto = { name: 'Aspirin', dosage: '100mg', frequency: '', duration: '3 days' };
      const invalidDto: CreatePrescriptionDto = { consultationId, medications: [invalidMed] };

      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);

      await expect(service.createPrescription(doctorId, consultationId, invalidDto))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for medication with missing duration', async () => {
      const invalidMed: MedicationDto = { name: 'Aspirin', dosage: '100mg', frequency: 'Once daily', duration: '' };
      const invalidDto: CreatePrescriptionDto = { consultationId, medications: [invalidMed] };

      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);

      await expect(service.createPrescription(doctorId, consultationId, invalidDto))
        .rejects.toThrow(BadRequestException);
    });

    it('should handle notes being undefined', async () => {
      const dtoWithoutNotes: CreatePrescriptionDto = {
        consultationId,
        medications: validMedications,
      };

      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);
      prisma.prescription.create.mockResolvedValue({
        ...existingPrescription,
        notes: null,
      });

      const result = await service.createPrescription(doctorId, consultationId, dtoWithoutNotes);

      const createCall = prisma.prescription.create.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(createCall.data.notes).toBeNull();
      expect(result.notes).toBeNull();
    });

    it('should enqueue audit log after successful creation', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);
      prisma.prescription.create.mockResolvedValue(existingPrescription);

      await service.createPrescription(doctorId, consultationId, validCreateDto);

      expect(auditQueue.add).toHaveBeenCalledWith(
        'audit-entry',
        expect.objectContaining({
          userId: doctorId,
          action: 'PRESCRIPTION_CREATED',
          resourceType: 'Prescription',
          resourceId: prescriptionId,
          requestPayload: expect.objectContaining({
            consultationId,
            medicationCount: 2,
          }),
        }),
        expect.any(Object),
      );
    });

    it('should continue even if audit queue fails', async () => {
      prisma.consultation.findUnique.mockResolvedValue({
        ...completedConsultation,
        doctor: { userId: doctorId },
      });
      prisma.prescription.findUnique.mockResolvedValue(null);
      prisma.prescription.create.mockResolvedValue(existingPrescription);
      auditQueue.add.mockRejectedValue(new Error('Queue error'));

      const result = await service.createPrescription(doctorId, consultationId, validCreateDto);

      expect(result).toEqual(existingPrescription);
    });
  });

  // ─── updatePrescription Tests ─────────────────────────────────────────────────

  describe('updatePrescription', () => {
    const updatedMedications: MedicationDto[] = [
      { name: 'Ibuprofen', dosage: '400mg', frequency: 'Three times daily', duration: '5 days' },
    ];

    const validUpdateDto: UpdatePrescriptionDto = {
      medications: updatedMedications,
      notes: 'Updated notes',
    };

    it('should update prescription within 24-hour window', async () => {
      const recentPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(),
      });

      prisma.prescription.findUnique.mockResolvedValue(recentPrescription);
      prisma.prescription.update.mockResolvedValue({
        ...recentPrescription,
        medications: updatedMedications,
        notes: 'Updated notes',
      });

      const result = await service.updatePrescription(doctorId, prescriptionId, validUpdateDto);

      expect(result.medications).toEqual(updatedMedications);
      expect(result.notes).toBe('Updated notes');
      expect(prisma.prescription.update).toHaveBeenCalledWith({
        where: { id: prescriptionId },
        data: {
          medications: updatedMedications,
          notes: 'Updated notes',
        },
      });
    });

    it('should throw NotFoundException when prescription not found', async () => {
      prisma.prescription.findUnique.mockResolvedValue(null);

      await expect(service.updatePrescription(doctorId, 'nonexistent-id', validUpdateDto))
        .rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when doctor does not own the prescription', async () => {
      const prescription = createTestPrescription({
        id: prescriptionId,
        doctorId: otherDoctorId,
        createdAt: new Date(),
      });

      prisma.prescription.findUnique.mockResolvedValue(prescription);

      await expect(service.updatePrescription(doctorId, prescriptionId, validUpdateDto))
        .rejects.toThrow(ForbiddenException);
      await expect(service.updatePrescription(doctorId, prescriptionId, validUpdateDto))
        .rejects.toThrow('You can only update your own prescriptions');
    });

    it('should throw ForbiddenException when past 24-hour edit window', async () => {
      const oldPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000), // 25 hours ago
      });

      prisma.prescription.findUnique.mockResolvedValue(oldPrescription);

      await expect(service.updatePrescription(doctorId, prescriptionId, validUpdateDto))
        .rejects.toThrow(ForbiddenException);
      await expect(service.updatePrescription(doctorId, prescriptionId, validUpdateDto))
        .rejects.toThrow('Prescriptions can only be updated within 24 hours');
    });

    it('should allow update exactly at 24-hour boundary', async () => {
      const boundaryPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000), // exactly 24 hours ago
      });

      prisma.prescription.findUnique.mockResolvedValue(boundaryPrescription);
      prisma.prescription.update.mockResolvedValue({
        ...boundaryPrescription,
        medications: updatedMedications,
      });

      const result = await service.updatePrescription(doctorId, prescriptionId, { medications: updatedMedications });

      expect(result).toBeDefined();
    });

    it('should update only notes when medications not provided', async () => {
      const notesOnlyDto: UpdatePrescriptionDto = { notes: 'Only notes changed' };
      const recentPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(),
        medications: validMedications,
      });

      prisma.prescription.findUnique.mockResolvedValue(recentPrescription);
      prisma.prescription.update.mockResolvedValue({
        ...recentPrescription,
        notes: 'Only notes changed',
      });

      const result = await service.updatePrescription(doctorId, prescriptionId, notesOnlyDto);

      const updateCall = prisma.prescription.update.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(updateCall.data.medications).toBeUndefined();
      expect(updateCall.data.notes).toBe('Only notes changed');
    });

    it('should throw BadRequestException when updated medications have empty array', async () => {
      const emptyMedicationsDto: UpdatePrescriptionDto = { medications: [] };
      const recentPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(),
      });

      prisma.prescription.findUnique.mockResolvedValue(recentPrescription);

      await expect(service.updatePrescription(doctorId, prescriptionId, emptyMedicationsDto))
        .rejects.toThrow(BadRequestException);
      await expect(service.updatePrescription(doctorId, prescriptionId, emptyMedicationsDto))
        .rejects.toThrow('At least one medication is required');
    });

    it('should enqueue audit log after successful update', async () => {
      const recentPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(),
      });

      prisma.prescription.findUnique.mockResolvedValue(recentPrescription);
      prisma.prescription.update.mockResolvedValue({
        ...recentPrescription,
        medications: updatedMedications,
      });

      await service.updatePrescription(doctorId, prescriptionId, validUpdateDto);

      expect(auditQueue.add).toHaveBeenCalledWith(
        'audit-entry',
        expect.objectContaining({
          userId: doctorId,
          action: 'PRESCRIPTION_UPDATED',
          resourceType: 'Prescription',
          resourceId: prescriptionId,
        }),
        expect.any(Object),
      );
    });

    it('should continue even if audit queue fails during update', async () => {
      const recentPrescription = createTestPrescription({
        id: prescriptionId,
        doctorId,
        createdAt: new Date(),
      });

      prisma.prescription.findUnique.mockResolvedValue(recentPrescription);
      prisma.prescription.update.mockResolvedValue({
        ...recentPrescription,
        medications: updatedMedications,
      });
      auditQueue.add.mockRejectedValue(new Error('Queue error'));

      const result = await service.updatePrescription(doctorId, prescriptionId, validUpdateDto);

      expect(result.medications).toEqual(updatedMedications);
    });
  });
});