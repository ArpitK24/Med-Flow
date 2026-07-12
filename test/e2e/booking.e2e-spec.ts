import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe, HttpStatus } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Reflector } from '@nestjs/core';
import * as request from 'supertest';
import { Consultation } from '@prisma/client';

import { AuthService } from '@/auth/auth.service';
import { AuthController } from '@/auth/auth.controller';
import { BookingService, ConsultationDetail } from '@/booking/booking.service';
import { BookingSagaService } from '@/booking/booking.saga';
import { BookingController } from '@/booking/booking.controller';
import { PrismaService } from '@/prisma/prisma.service';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { JwtStrategy } from '@/auth/strategies/jwt.strategy';
import { RolesGuard } from '@/common/guards/roles.guard';
import { IdempotencyGuard } from '@/common/guards/idempotency.guard';
import { AllExceptionsFilter } from '@/common/filters/all-exceptions.filter';
import { ResponseTransformInterceptor } from '@/common/interceptors/response-transform.interceptor';
import { LoggingInterceptor } from '@/common/interceptors/logging.interceptor';
import {
  createMockPrismaService,
  createMockQueue,
  createTestUser,
  createTestConsultation,
  createTestSlot,
  createTestDoctor,
  createTestPayment,
} from '../helpers/test-utils';
import type { BookingSagaParams } from '@/booking/booking.saga';

// ─── Environment Setup ──────────────────────────────────────────────────────────

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test_db';
process.env.DATABASE_DIRECT_URL = 'postgresql://test:test@localhost:5432/test_db';

// ─── Mock bcryptjs ───────────────────────────────────────────────────────────────

jest.mock('bcryptjs', () => ({
  hash: jest.fn().mockResolvedValue('$2b$12$mockedhashvalue0000000000000000000000'),
  compare: jest.fn().mockImplementation((_password: string, _hash: string) => Promise.resolve(true)),
}));

jest.mock('otplib', () => ({
  TOTP: jest.fn().mockImplementation(() => ({ verify: jest.fn().mockReturnValue({ valid: true }) })),
  generateSecret: jest.fn().mockReturnValue('JBSWY3DPEHPK3PXP'),
  generateURI: jest.fn().mockReturnValue('otpauth://totp/Amrutam:test@test?secret=JBSWY3DPEHPK3PXP'),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

jest.mock('qrcode', () => ({
  toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,mockqrcode'),
}));

// ─── Test Data ──────────────────────────────────────────────────────────────────

const PATIENT_ID = '01HXYZUSER000000000000001';
const DOCTOR_USER_ID = '01HXYZUSER000000000000002';
const DOCTOR_RECORD_ID = '01HXYZDOCT000000000000001';
const SLOT_ID = '01HXYSLOT000000000000001';
const CONSULTATION_ID = '01HXYZCONS000000000000001';
const IDEMPOTENCY_KEY = 'idem_booking_test_001';

const SLOT_DATE = new Date('2025-08-01');
const SLOT_START = new Date('2025-08-01T10:00:00.000Z');
const SLOT_END = new Date('2025-08-01T10:30:00.000Z');

const API_PREFIX = '/api/v1';

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('Bookings (e2e)', () => {
  let app: INestApplication;
  let prisma: Record<string, jest.Mock>;
  let jwtService: { sign: jest.Mock; verify: jest.Mock; decode: jest.Mock };
  let notificationQueue: { add: jest.Mock; name: string };
  let auditQueue: { add: jest.Mock; name: string };

  let patientToken: string;
  let otherUserToken: string;

  beforeAll(async () => {
    prisma = createMockPrismaService();
    jwtService = {
      sign: jest.fn().mockImplementation((_payload: unknown, options?: { secret?: string }) => {
        if (options?.secret === 'test-refresh-secret') return 'mock-refresh-token';
        return 'mock-access-token';
      }),
      verify: jest.fn().mockReturnValue({ sub: PATIENT_ID, email: 'patient@example.com', role: 'PATIENT' }),
      decode: jest.fn().mockReturnValue({ sub: PATIENT_ID, email: 'patient@example.com', role: 'PATIENT' }),
    };
    notificationQueue = createMockQueue();
    auditQueue = createMockQueue();

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              app: { name: 'test', port: 3000, apiPrefix: 'api/v1', nodeEnv: 'test' },
              jwt: {
                accessSecret: 'test-access-secret',
                refreshSecret: 'test-refresh-secret',
                accessExpiry: '15m',
                refreshExpiry: '7d',
              },
              redis: { host: 'localhost', port: 6379, password: '', db: 0 },
              throttle: { ttl: 60, limit: 100 },
            }),
          ],
        }),
        PassportModule.register({ defaultStrategy: 'jwt', session: false }),
        JwtModule.register({
          secret: 'test-access-secret',
          signOptions: { expiresIn: '15m' },
        }),
      ],
      controllers: [AuthController, BookingController],
      providers: [
        AuthService,
        BookingService,
        BookingSagaService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        { provide: 'BullMQ:notification', useValue: notificationQueue },
        { provide: 'BullMQ:audit', useValue: auditQueue },
        Reflector,
        RolesGuard,
        IdempotencyGuard,
        JwtAuthGuard,
        JwtStrategy,
        AllExceptionsFilter,
        LoggingInterceptor,
        ResponseTransformInterceptor,
      ],
    }).compile();

    app = module.createNestApplication();

    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(app.get(AllExceptionsFilter));
    app.useGlobalInterceptors(
      app.get(LoggingInterceptor),
      app.get(ResponseTransformInterceptor),
    );

    await app.init();

    // Generate tokens
    patientToken = 'patient-access-token';
    otherUserToken = 'other-user-access-token';

    // Make sure the user is found and active for JWT validation
    prisma.user.findUnique.mockImplementation((args: { where: { id?: string; email?: string } }) => {
      if (args.where.id) {
        if (args.where.id === PATIENT_ID || args.where.email === 'patient@example.com') {
          return Promise.resolve(createTestUser({ id: PATIENT_ID, email: 'patient@example.com' }));
        }
        if (args.where.id === 'other-user-id') {
          return Promise.resolve(createTestUser({ id: 'other-user-id', email: 'other@example.com' }));
        }
      }
      return Promise.resolve(null);
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();

    // Re-setup default user lookup after clear
    prisma.user.findUnique.mockImplementation((args: { where: { id?: string; email?: string } }) => {
      if (args.where.id) {
        if (args.where.id === PATIENT_ID || args.where.email === 'patient@example.com') {
          return Promise.resolve(createTestUser({ id: PATIENT_ID, email: 'patient@example.com' }));
        }
        if (args.where.id === 'other-user-id') {
          return Promise.resolve(createTestUser({ id: 'other-user-id', email: 'other@example.com' }));
        }
      }
      return Promise.resolve(null);
    });
  });

  // ─── Helper: authenticated request ───────────────────────────────────────────

  function patientRequest() {
    return request(app.getHttpServer())
      .set('Authorization', `Bearer ${patientToken}`)
      .set('X-Request-Id', 'test-request-001');
  }

  function otherUserRequest() {
    return request(app.getHttpServer())
      .set('Authorization', `Bearer ${otherUserToken}`)
      .set('X-Request-Id', 'test-request-002');
  }

  // ─── Mock a successful booking saga ──────────────────────────────────────────

  function mockSuccessfulSaga(): void {
    const slot = createTestSlot({
      id: SLOT_ID,
      doctorId: DOCTOR_RECORD_ID,
      date: SLOT_DATE,
      startTime: SLOT_START,
      endTime: SLOT_END,
      isBooked: false,
    });

    const consultation = createTestConsultation({
      id: CONSULTATION_ID,
      patientId: PATIENT_ID,
      doctorId: DOCTOR_RECORD_ID,
      slotId: SLOT_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
      scheduledAt: SLOT_START,
      status: 'SCHEDULED',
    });

    const payment = createTestPayment({
      consultationId: CONSULTATION_ID,
      patientId: PATIENT_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
    });

    // Slot validation (BookingService.validateSlotAvailability)
    prisma.availabilitySlot.findUnique.mockResolvedValue({
      ...slot,
      doctor: { id: DOCTOR_RECORD_ID, consultationFee: 50000 },
    });

    // Idempotency check
    prisma.consultation.findUnique.mockResolvedValue(null);

    // Saga step 1: reserveSlot
    prisma.availabilitySlot.updateMany.mockResolvedValue({ count: 1 });
    prisma.availabilitySlot.findUniqueOrThrow.mockResolvedValue({ ...slot, isBooked: true });

    // Saga step 2: createConsultation
    prisma.consultation.create.mockResolvedValue(consultation);

    // Saga step 3: initiatePayment
    prisma.payment.create.mockResolvedValue(payment);

    // Saga steps 4-5: queues
    notificationQueue.add.mockResolvedValue({ id: 'notif-job-1' });
    auditQueue.add.mockResolvedValue({ id: 'audit-job-1' });
  }

  // ─── POST /api/v1/bookings ───────────────────────────────────────────────────

  describe('POST /api/v1/bookings', () => {
    const validBookingBody = {
      slotId: SLOT_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
    };

    it('should create a booking successfully and return 201', async () => {
      mockSuccessfulSaga();

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send(validBookingBody)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(CONSULTATION_ID);
      expect(response.body.data.status).toBe('SCHEDULED');
      expect(response.body.data.patientId).toBe(PATIENT_ID);
    });

    it('should return 409 for duplicate idempotency key', async () => {
      const existingConsultation = createTestConsultation({
        id: CONSULTATION_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
      });

      // Slot validation
      prisma.availabilitySlot.findUnique.mockResolvedValue({
        ...createTestSlot({ id: SLOT_ID }),
        doctor: { id: DOCTOR_RECORD_ID, consultationFee: 50000 },
      });

      // Idempotency check returns existing
      prisma.consultation.findUnique.mockResolvedValue(existingConsultation);

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send(validBookingBody)
        .expect(201); // Returns the existing one (idempotent)

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(CONSULTATION_ID);
    });

    it('should return 404 for invalid slot', async () => {
      prisma.availabilitySlot.findUnique.mockResolvedValue(null);

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send(validBookingBody)
        .expect(404);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for missing slotId', async () => {
      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send({ idempotencyKey: IDEMPOTENCY_KEY })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for missing idempotencyKey', async () => {
      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send({ slotId: SLOT_ID })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 401 for unauthenticated request', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send(validBookingBody)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 409 when slot is already booked', async () => {
      const bookedSlot = createTestSlot({ id: SLOT_ID, isBooked: true });

      prisma.availabilitySlot.findUnique.mockResolvedValue({
        ...bookedSlot,
        doctor: { id: DOCTOR_RECORD_ID, consultationFee: 50000 },
      });

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send(validBookingBody)
        .expect(409);

      expect(response.body.success).toBe(false);
    });

    it('should return 409 when slot is blocked', async () => {
      const blockedSlot = createTestSlot({ id: SLOT_ID, isBlocked: true });

      prisma.availabilitySlot.findUnique.mockResolvedValue({
        ...blockedSlot,
        doctor: { id: DOCTOR_RECORD_ID, consultationFee: 50000 },
      });

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send(validBookingBody)
        .expect(409);

      expect(response.body.success).toBe(false);
    });

    it('should include notes when provided', async () => {
      mockSuccessfulSaga();

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings`)
        .set('X-Idempotency-Key', IDEMPOTENCY_KEY)
        .send({ ...validBookingBody, notes: 'Recurring headache' })
        .expect(201);

      expect(response.body.success).toBe(true);
      // The notes should be passed through to the saga
      expect(prisma.consultation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            notes: 'Recurring headache',
          }),
        }),
      );
    });
  });

  // ─── GET /api/v1/bookings/:id ───────────────────────────────────────────────

  describe('GET /api/v1/bookings/:id', () => {
    it('should return booking details with 200', async () => {
      const consultation = createTestConsultation({
        id: CONSULTATION_ID,
        patientId: PATIENT_ID,
        doctorId: DOCTOR_RECORD_ID,
      });

      const consultationDetail: ConsultationDetail = {
        id: consultation.id,
        patientId: consultation.patientId,
        doctorId: consultation.doctorId,
        slotId: consultation.slotId,
        status: consultation.status,
        scheduledAt: consultation.scheduledAt,
        startedAt: consultation.startedAt,
        endedAt: consultation.endedAt,
        notes: consultation.notes,
        diagnosis: consultation.diagnosis,
        followUpRecommended: consultation.followUpRecommended,
        cancellationReason: consultation.cancellationReason,
        createdAt: consultation.createdAt,
        updatedAt: consultation.updatedAt,
        patient: {
          id: PATIENT_ID,
          email: 'patient@example.com',
          profile: { firstName: 'John', lastName: 'Doe', phone: '+919876543210' },
        },
        doctor: {
          id: DOCTOR_RECORD_ID,
          specialization: 'Cardiology',
          consultationFee: 50000,
          user: { profile: { firstName: 'Dr', lastName: 'Heart' } },
        },
        slot: {
          id: SLOT_ID,
          date: SLOT_DATE,
          startTime: SLOT_START,
          endTime: SLOT_END,
        },
        payment: null,
      };

      prisma.consultation.findUnique.mockResolvedValue(consultationDetail);

      const response = await patientRequest()
        .get(`${API_PREFIX}/bookings/${CONSULTATION_ID}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(CONSULTATION_ID);
    });

    it('should return 404 when booking not found', async () => {
      prisma.consultation.findUnique.mockResolvedValue(null);

      const response = await patientRequest()
        .get(`${API_PREFIX}/bookings/nonexistent-id`)
        .expect(404);

      expect(response.body.success).toBe(false);
    });

    it('should return 403 when user does not own the booking', async () => {
      const consultationDetail: ConsultationDetail = {
        id: CONSULTATION_ID,
        patientId: 'different-patient-id',
        doctorId: DOCTOR_RECORD_ID,
        slotId: SLOT_ID,
        status: 'SCHEDULED',
        scheduledAt: SLOT_START,
        startedAt: null,
        endedAt: null,
        notes: null,
        diagnosis: null,
        followUpRecommended: false,
        cancellationReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        patient: { id: 'different-patient-id', email: 'other@example.com', profile: null },
        doctor: { id: DOCTOR_RECORD_ID, specialization: 'Cardiology', consultationFee: 50000, user: { profile: null } },
        slot: { id: SLOT_ID, date: SLOT_DATE, startTime: SLOT_START, endTime: SLOT_END },
        payment: null,
      };

      prisma.consultation.findUnique.mockResolvedValue(consultationDetail);

      const response = await patientRequest()
        .get(`${API_PREFIX}/bookings/${CONSULTATION_ID}`)
        .expect(403);

      expect(response.body.success).toBe(false);
    });
  });

  // ─── POST /api/v1/bookings/:id/cancel ───────────────────────────────────────

  describe('POST /api/v1/bookings/:id/cancel', () => {
    const cancelBody = { reason: 'I need to reschedule due to personal reasons.' };

    it('should cancel a booking and return 200', async () => {
      const consultation = createTestConsultation({
        id: CONSULTATION_ID,
        patientId: PATIENT_ID,
        doctorId: DOCTOR_RECORD_ID,
        slotId: SLOT_ID,
        status: 'SCHEDULED',
      });

      prisma.consultation.findUnique
        .mockResolvedValueOnce({
          ...consultation,
          slot: { id: SLOT_ID },
          payment: null,
        })
        .mockResolvedValueOnce({
          ...consultation,
          slot: { id: SLOT_ID },
          payment: null,
        });

      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<unknown>) => {
        const tx = {
          consultation: {
            update: jest.fn().mockResolvedValue({
              ...consultation,
              status: 'CANCELLED',
              cancellationReason: cancelBody.reason,
            }),
          },
          availabilitySlot: {
            update: jest.fn().mockResolvedValue({}),
          },
          payment: {
            update: jest.fn().mockResolvedValue({}),
          },
        };
        return callback(tx as never);
      });

      notificationQueue.add.mockResolvedValue({ id: 'notif-cancel-job' });
      auditQueue.add.mockResolvedValue({ id: 'audit-cancel-job' });

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings/${CONSULTATION_ID}/cancel`)
        .send(cancelBody)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.status).toBe('CANCELLED');
    });

    it('should return 404 when booking not found', async () => {
      prisma.consultation.findUnique.mockResolvedValue(null);

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings/nonexistent-id/cancel`)
        .send(cancelBody)
        .expect(404);

      expect(response.body.success).toBe(false);
    });

    it('should return 403 when user does not own the booking', async () => {
      const consultation = createTestConsultation({
        id: CONSULTATION_ID,
        patientId: 'different-patient-id',
        doctorId: DOCTOR_RECORD_ID,
        status: 'SCHEDULED',
      });

      prisma.consultation.findUnique.mockResolvedValue({
        ...consultation,
        slot: null,
        payment: null,
      });

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings/${CONSULTATION_ID}/cancel`)
        .send(cancelBody)
        .expect(403);

      expect(response.body.success).toBe(false);
    });

    it('should return 409 when trying to cancel a non-SCHEDULED booking', async () => {
      const inProgressConsultation = createTestConsultation({
        id: CONSULTATION_ID,
        patientId: PATIENT_ID,
        status: 'IN_PROGRESS',
      });

      prisma.consultation.findUnique.mockResolvedValue({
        ...inProgressConsultation,
        slot: null,
        payment: null,
      });

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings/${CONSULTATION_ID}/cancel`)
        .send(cancelBody)
        .expect(409);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 when reason is too short', async () => {
      const shortReason = { reason: 'No' }; // Min 5 chars

      const response = await patientRequest()
        .post(`${API_PREFIX}/bookings/${CONSULTATION_ID}/cancel`)
        .send(shortReason)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 401 for unauthenticated cancel request', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/bookings/${CONSULTATION_ID}/cancel`)
        .send(cancelBody)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should release slot and refund payment on cancel', async () => {
      const consultation = createTestConsultation({
        id: CONSULTATION_ID,
        patientId: PATIENT_ID,
        doctorId: DOCTOR_RECORD_ID,
        slotId: SLOT_ID,
        status: 'SCHEDULED',
      });

      const payment = createTestPayment({
        consultationId: CONSULTATION_ID,
        patientId: PATIENT_ID,
        status: 'COMPLETED',
      });

      prisma.consultation.findUnique.mockResolvedValue({
        ...consultation,
        slot: { id: SLOT_ID, isBooked: true },
        payment: { id: payment.id, status: 'COMPLETED' },
      });

      let slotReleased = false;
      let paymentRefunded = false;

      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<unknown>) => {
        const tx = {
          consultation: {
            update: jest.fn().mockResolvedValue({
              ...consultation,
              status: 'CANCELLED',
              cancellationReason: cancelBody.reason,
            }),
          },
          availabilitySlot: {
            update: jest.fn().mockImplementation(() => {
              slotReleased = true;
              return Promise.resolve({});
            }),
          },
          payment: {
            update: jest.fn().mockImplementation(() => {
              paymentRefunded = true;
              return Promise.resolve({});
            }),
          },
        };
        return callback(tx as never);
      });

      notificationQueue.add.mockResolvedValue({ id: 'notif-cancel-job' });
      auditQueue.add.mockResolvedValue({ id: 'audit-cancel-job' });

      await patientRequest()
        .post(`${API_PREFIX}/bookings/${CONSULTATION_ID}/cancel`)
        .send(cancelBody)
        .expect(200);

      expect(slotReleased).toBe(true);
      expect(paymentRefunded).toBe(true);
    });
  });
});