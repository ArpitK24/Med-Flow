import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Consultation, ConsultationStatus, UserRole } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { EndConsultationDto } from './dto/end-consultation.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

interface DoctorProfile {
  id: string;
  specialization: string;
  consultationFee: number;
  rating: number;
  isVerified: boolean;
  user: {
    id: string;
    email: string;
    profile: {
      firstName: string;
      lastName: string;
      phone: string | null;
      avatarUrl: string | null;
    } | null;
  };
}

interface PatientProfile {
  id: string;
  email: string;
  profile: {
    firstName: string;
    lastName: string;
    phone: string | null;
    dateOfBirth: Date | null;
    gender: string | null;
  } | null;
}

interface PaymentSummary {
  id: string;
  amount: number;
  method: string;
  status: string;
  createdAt: Date;
}

interface PrescriptionSummary {
  id: string;
  medications: unknown;
  notes: string | null;
  createdAt: Date;
}

export interface ConsultationWithDetails {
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
  doctor: DoctorProfile;
  patient: PatientProfile;
  prescription: PrescriptionSummary | null;
  payment: PaymentSummary | null;
}

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class ConsultationService {
  private readonly logger = new Logger(ConsultationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('audit') private readonly auditQueue: Queue,
  ) {}

  async startConsultation(
    doctorId: string,
    consultationId: string,
  ): Promise<Consultation> {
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

    if (consultation.doctor.userId !== doctorId) {
      throw new ForbiddenException(
        'You do not own this consultation',
      );
    }

    if (consultation.status !== ConsultationStatus.SCHEDULED) {
      throw new ConflictException(
        `Cannot start consultation with status "${consultation.status}". Only SCHEDULED consultations can be started.`,
      );
    }

    const updated = await this.prisma.consultation.update({
      where: { id: consultationId },
      data: {
        status: ConsultationStatus.IN_PROGRESS,
        startedAt: new Date(),
      },
    });

    await this.enqueueAuditLog(doctorId, 'UPDATE', 'Consultation', consultationId, {
      action: 'START_CONSULTATION',
      consultationId,
    });

    this.logger.log(
      `Consultation ${consultationId} started by doctor user ${doctorId}`,
    );

    return updated;
  }

  async endConsultation(
    doctorId: string,
    consultationId: string,
    dto: EndConsultationDto,
  ): Promise<Consultation> {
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

    if (consultation.doctor.userId !== doctorId) {
      throw new ForbiddenException(
        'You do not own this consultation',
      );
    }

    if (consultation.status !== ConsultationStatus.IN_PROGRESS) {
      throw new ConflictException(
        `Cannot end consultation with status "${consultation.status}". Only IN_PROGRESS consultations can be ended.`,
      );
    }

    const updated = await this.prisma.consultation.update({
      where: { id: consultationId },
      data: {
        status: ConsultationStatus.COMPLETED,
        endedAt: new Date(),
        diagnosis: dto.diagnosis ?? null,
        notes: dto.notes ?? null,
        followUpRecommended: dto.followUpRecommended ?? false,
      },
    });

    await this.enqueueAuditLog(doctorId, 'UPDATE', 'Consultation', consultationId, {
      action: 'END_CONSULTATION',
      consultationId,
      diagnosis: dto.diagnosis,
      followUpRecommended: dto.followUpRecommended,
    });

    this.logger.log(
      `Consultation ${consultationId} ended by doctor user ${doctorId}`,
    );

    return updated;
  }

  async markNoShow(consultationId: string): Promise<Consultation> {
    const consultation = await this.prisma.consultation.findUnique({
      where: { id: consultationId },
    });

    if (!consultation) {
      throw new NotFoundException(
        `Consultation with id "${consultationId}" not found`,
      );
    }

    if (consultation.status !== ConsultationStatus.SCHEDULED) {
      throw new ConflictException(
        `Cannot mark consultation with status "${consultation.status}" as no-show. Only SCHEDULED consultations can be marked as no-show.`,
      );
    }

    const updated = await this.prisma.consultation.update({
      where: { id: consultationId },
      data: {
        status: ConsultationStatus.NO_SHOW,
      },
    });

    this.logger.log(`Consultation ${consultationId} marked as NO_SHOW`);

    return updated;
  }

  async getConsultation(
    userId: string,
    consultationId: string,
  ): Promise<ConsultationWithDetails> {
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
        doctor: {
          select: {
            id: true,
            specialization: true,
            consultationFee: true,
            rating: true,
            isVerified: true,
            user: {
              select: {
                id: true,
                email: true,
                profile: {
                  select: {
                    firstName: true,
                    lastName: true,
                    phone: true,
                    avatarUrl: true,
                  },
                },
              },
            },
          },
        },
        patient: {
          select: {
            id: true,
            email: true,
            profile: {
              select: {
                firstName: true,
                lastName: true,
                phone: true,
                dateOfBirth: true,
                gender: true,
              },
            },
          },
        },
        prescription: {
          select: {
            id: true,
            medications: true,
            notes: true,
            createdAt: true,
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

    const isPatient = consultation.patientId === userId;
    const isDoctor = consultation.doctor.user.id === userId;

    if (!isPatient && !isDoctor) {
      throw new ForbiddenException(
        'You do not have permission to view this consultation',
      );
    }

    return consultation as ConsultationWithDetails;
  }

  async getActiveConsultation(doctorId: string): Promise<Consultation | null> {
    const doctor = await this.prisma.doctor.findUnique({
      where: { userId: doctorId },
      select: { id: true },
    });

    if (!doctor) {
      throw new NotFoundException('Doctor profile not found for this user');
    }

    return this.prisma.consultation.findFirst({
      where: {
        doctorId: doctor.id,
        status: ConsultationStatus.IN_PROGRESS,
      },
    });
  }

  private checkOwnership(
    userId: string,
    consultation: Consultation,
    allowedRoles: UserRole[],
  ): void {
    const isPatient = consultation.patientId === userId;
    const isDoctor = consultation.doctorId === userId;
    // Admin/SUPER_ADMIN access is granted via allowedRoles in the controller guard
    if (!isPatient && !isDoctor && !allowedRoles.includes(UserRole.ADMIN)) {
      throw new ForbiddenException(
        'You do not have permission to access this consultation',
      );
    }
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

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
          classification: 'CONFIDENTIAL',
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