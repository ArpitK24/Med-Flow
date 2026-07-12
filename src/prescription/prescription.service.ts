import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma, Prescription, ConsultationStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { PaginationQueryDto, buildPaginationMeta, getSkipValue } from '@/common/dto/pagination.dto';
import { CreatePrescriptionDto } from './dto/create-prescription.dto';
import { MedicationDto } from './dto/medication.dto';
import { UpdatePrescriptionDto } from './dto/update-prescription.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

interface ConsultationSummary {
  id: string;
  scheduledAt: Date;
  diagnosis: string | null;
  status: ConsultationStatus;
}

interface DoctorSummary {
  id: string;
  email: string;
  profile: {
    firstName: string;
    lastName: string;
  } | null;
}

export interface PrescriptionWithConsultation {
  id: string;
  consultationId: string;
  doctorId: string;
  patientId: string;
  medications: unknown;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  consultation: ConsultationSummary;
  doctor: DoctorSummary;
}

export interface PaginatedPrescriptionResponse {
  data: Prescription[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// ─── Constants ──────────────────────────────────────────────────────────────────

const PRESCRIPTION_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class PrescriptionService {
  private readonly logger = new Logger(PrescriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('audit') private readonly auditQueue: Queue,
  ) {}

  async createPrescription(
    doctorId: string,
    consultationId: string,
    dto: CreatePrescriptionDto,
  ): Promise<Prescription> {
    // 1. Validate the consultation exists and is COMPLETED
    const consultation = await this.prisma.consultation.findUnique({
      where: { id: consultationId },
      include: {
        doctor: {
          select: { userId: true },
        },
      },
    });

    if (!consultation) {
      throw new NotFoundException(
        `Consultation with id "${consultationId}" not found`,
      );
    }

    if (consultation.status !== ConsultationStatus.COMPLETED) {
      throw new ConflictException(
        `Cannot create prescription for consultation with status "${consultation.status}". Only COMPLETED consultations can have prescriptions.`,
      );
    }

    // 2. Verify the doctor owns the consultation
    if (consultation.doctor.userId !== doctorId) {
      throw new ForbiddenException(
        'You do not own this consultation',
      );
    }

    // 3. Idempotency: check if a prescription already exists for this consultation
    const existingPrescription = await this.prisma.prescription.findUnique({
      where: { consultationId },
    });

    if (existingPrescription) {
      return existingPrescription;
    }

    // 4. Validate medications
    this.validateMedications(dto.medications);

    // 5. Create the prescription
    const prescription = await this.prisma.prescription.create({
      data: {
        consultationId,
        doctorId,
        patientId: consultation.patientId,
        medications: dto.medications as unknown as Prisma.InputJsonValue,
        notes: dto.notes ?? null,
      },
    });

    await this.enqueueAuditLog(doctorId, 'PRESCRIPTION_CREATED', 'Prescription', prescription.id, {
      consultationId,
      medicationCount: dto.medications.length,
    });

    this.logger.log(
      `Prescription ${prescription.id} created for consultation ${consultationId} by doctor ${doctorId}`,
    );

    return prescription;
  }

  async updatePrescription(
    doctorId: string,
    prescriptionId: string,
    dto: UpdatePrescriptionDto,
  ): Promise<Prescription> {
    const prescription = await this.prisma.prescription.findUnique({
      where: { id: prescriptionId },
    });

    if (!prescription) {
      throw new NotFoundException(
        `Prescription with id "${prescriptionId}" not found`,
      );
    }

    // Verify the doctor owns this prescription
    if (prescription.doctorId !== doctorId) {
      throw new ForbiddenException(
        'You can only update your own prescriptions',
      );
    }

    // Check 24-hour edit window
    const elapsedMs = Date.now() - prescription.createdAt.getTime();
    if (elapsedMs > PRESCRIPTION_EDIT_WINDOW_MS) {
      throw new ForbiddenException(
        'Prescriptions can only be updated within 24 hours of creation',
      );
    }

    // Validate medications if provided
    if (dto.medications) {
      this.validateMedications(dto.medications);
    }

    const updated = await this.prisma.prescription.update({
      where: { id: prescriptionId },
      data: {
        ...(dto.medications && {
          medications: dto.medications as unknown as Prisma.InputJsonValue,
        }),
        ...(dto.notes !== undefined && { notes: dto.notes }),
      },
    });

    await this.enqueueAuditLog(doctorId, 'PRESCRIPTION_UPDATED', 'Prescription', prescriptionId, {
      medicationCount: dto.medications?.length,
      hasNotes: dto.notes !== undefined,
    });

    this.logger.log(
      `Prescription ${prescriptionId} updated by doctor ${doctorId}`,
    );

    return updated;
  }

  async getPrescription(
    userId: string,
    prescriptionId: string,
  ): Promise<PrescriptionWithConsultation> {
    const prescription = await this.prisma.prescription.findUnique({
      where: { id: prescriptionId },
      select: {
        id: true,
        consultationId: true,
        doctorId: true,
        patientId: true,
        medications: true,
        notes: true,
        createdAt: true,
        updatedAt: true,
        consultation: {
          select: {
            id: true,
            scheduledAt: true,
            diagnosis: true,
            status: true,
          },
        },
        doctor: {
          select: {
            id: true,
            email: true,
            profile: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    if (!prescription) {
      throw new NotFoundException(
        `Prescription with id "${prescriptionId}" not found`,
      );
    }

    // Only the patient or the prescribing doctor can view
    const isPatient = prescription.patientId === userId;
    const isDoctor = prescription.doctorId === userId;

    if (!isPatient && !isDoctor) {
      throw new ForbiddenException(
        'You do not have permission to view this prescription',
      );
    }

    return prescription as PrescriptionWithConsultation;
  }

  async getPrescriptionsByPatient(
    patientId: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedPrescriptionResponse> {
    const { page, limit, sortBy, sortOrder } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.PrescriptionWhereInput = {
      patientId,
    };

    const allowedSortFields: readonly string[] = [
      'createdAt',
      'updatedAt',
    ];

    const resolvedSortBy = allowedSortFields.includes(sortBy ?? '')
      ? sortBy
      : 'createdAt';

    const orderBy: Prisma.PrescriptionOrderByWithRelationInput = {
      [resolvedSortBy ?? 'createdAt']: sortOrder ?? 'desc',
    };

    const [prescriptions, total] = await Promise.all([
      this.prisma.prescription.findMany({
        where,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.prescription.count({ where }),
    ]);

    return {
      data: prescriptions,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getPrescriptionsByDoctor(
    doctorId: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedPrescriptionResponse> {
    const { page, limit, sortBy, sortOrder } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.PrescriptionWhereInput = {
      doctorId,
    };

    const allowedSortFields: readonly string[] = [
      'createdAt',
      'updatedAt',
    ];

    const resolvedSortBy = allowedSortFields.includes(sortBy ?? '')
      ? sortBy
      : 'createdAt';

    const orderBy: Prisma.PrescriptionOrderByWithRelationInput = {
      [resolvedSortBy ?? 'createdAt']: sortOrder ?? 'desc',
    };

    const [prescriptions, total] = await Promise.all([
      this.prisma.prescription.findMany({
        where,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.prescription.count({ where }),
    ]);

    return {
      data: prescriptions,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private validateMedications(medications: MedicationDto[]): void {
    if (!Array.isArray(medications) || medications.length === 0) {
      throw new BadRequestException('At least one medication is required');
    }

    for (let i = 0; i < medications.length; i++) {
      const med = medications[i];
      if (!med.name || typeof med.name !== 'string' || med.name.trim().length === 0) {
        throw new BadRequestException(
          `Medication at index ${i}: "name" is required and must be a non-empty string`,
        );
      }
      if (!med.dosage || typeof med.dosage !== 'string' || med.dosage.trim().length === 0) {
        throw new BadRequestException(
          `Medication at index ${i}: "dosage" is required and must be a non-empty string`,
        );
      }
      if (!med.frequency || typeof med.frequency !== 'string' || med.frequency.trim().length === 0) {
        throw new BadRequestException(
          `Medication at index ${i}: "frequency" is required and must be a non-empty string`,
        );
      }
      if (!med.duration || typeof med.duration !== 'string' || med.duration.trim().length === 0) {
        throw new BadRequestException(
          `Medication at index ${i}: "duration" is required and must be a non-empty string`,
        );
      }
    }
  }

  private async enqueueAuditLog(
    userId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    requestPayload: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.auditQueue.add(
        'audit-entry',
        {
          userId,
          action,
          resourceType,
          resourceId,
          classification: 'RESTRICTED',
          requestPayload,
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
        },
      );
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to enqueue audit log for ${resourceType} ${resourceId}: ${message}`,
      );
    }
  }
}