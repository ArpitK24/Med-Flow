import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

// ─── Notification Job Payload Types ─────────────────────────────────────────────

interface BookingConfirmationPayload {
  consultationId: string;
  patientId: string;
  doctorId: string;
  scheduledAt: string;
}

interface BookingCancellationPayload {
  consultationId: string;
  patientId: string;
  doctorId: string;
  reason?: string;
}

interface ConsultationReminderPayload {
  consultationId: string;
  patientId: string;
  doctorId: string;
  scheduledAt: string;
}

interface PrescriptionReadyPayload {
  consultationId: string;
  patientId: string;
  doctorId: string;
  prescriptionId: string;
}

type NotificationPayload =
  | BookingConfirmationPayload
  | BookingCancellationPayload
  | ConsultationReminderPayload
  | PrescriptionReadyPayload;

const VALID_JOB_TYPES = [
  'booking-confirmation',
  'booking-cancellation',
  'consultation-reminder',
  'prescription-ready',
] as const;

// ─── Processor ──────────────────────────────────────────────────────────────────

@Processor('notification', { concurrency: 3 })
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor() {
    super();
  }

  async process(job: Job<NotificationPayload, unknown, string>): Promise<void> {
    const jobType = job.name;

    if (!VALID_JOB_TYPES.includes(jobType as typeof VALID_JOB_TYPES[number])) {
      this.logger.warn(`Unknown notification job type: ${jobType}`);
      return;
    }

    const payload: NotificationPayload = job.data;

    switch (jobType) {
      case 'booking-confirmation': {
        const confirmPayload = payload as BookingConfirmationPayload;
        this.logger.log(
          `[BOOKING-CONFIRMATION] Consultation ${confirmPayload.consultationId} for patient ${confirmPayload.patientId} with doctor ${confirmPayload.doctorId} at ${confirmPayload.scheduledAt}`,
        );
        // TODO: Integrate with email/SMS provider
        break;
      }

      case 'booking-cancellation': {
        const cancelPayload = payload as BookingCancellationPayload;
        this.logger.log(
          `[BOOKING-CANCELLATION] Consultation ${cancelPayload.consultationId} cancelled. Reason: ${cancelPayload.reason ?? 'not specified'}`,
        );
        // TODO: Integrate with email/SMS provider
        break;
      }

      case 'consultation-reminder': {
        const reminderPayload = payload as ConsultationReminderPayload;
        this.logger.log(
          `[CONSULTATION-REMINDER] Reminder for consultation ${reminderPayload.consultationId} scheduled at ${reminderPayload.scheduledAt}`,
        );
        // TODO: Integrate with email/SMS provider
        break;
      }

      case 'prescription-ready': {
        const rxPayload = payload as PrescriptionReadyPayload;
        this.logger.log(
          `[PRESCRIPTION-READY] Prescription ${rxPayload.prescriptionId} for consultation ${rxPayload.consultationId}`,
        );
        // TODO: Integrate with email/SMS provider
        break;
      }
    }
  }
}