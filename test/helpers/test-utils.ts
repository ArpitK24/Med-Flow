import { Test, TestingModule } from '@nestjs/testing';
import { User, Doctor, Consultation, AvailabilitySlot, Profile, Payment, Prescription, UserRole, ConsultationStatus, PaymentStatus, PaymentMethod } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';

// ─── Factory Types ──────────────────────────────────────────────────────────────

interface UserOverrides {
  id?: string;
  email?: string;
  passwordHash?: string;
  role?: UserRole;
  isActive?: boolean;
  isMfaEnabled?: boolean;
  mfaSecret?: string | null;
  lastLoginAt?: Date | null;
  failedAttempts?: number;
  lockedUntil?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface ProfileOverrides {
  id?: string;
  userId?: string;
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  dateOfBirth?: Date | null;
  gender?: string | null;
  address?: unknown;
  avatarUrl?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface DoctorOverrides {
  id?: string;
  userId?: string;
  specialization?: string;
  licenseNumber?: string;
  experienceYears?: number;
  bio?: string | null;
  consultationFee?: number;
  rating?: number;
  totalReviews?: number;
  isVerified?: boolean;
  isActive?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

interface SlotOverrides {
  id?: string;
  doctorId?: string;
  date?: Date;
  startTime?: Date;
  endTime?: Date;
  isBooked?: boolean;
  isBlocked?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

interface ConsultationOverrides {
  id?: string;
  patientId?: string;
  doctorId?: string;
  slotId?: string | null;
  status?: ConsultationStatus;
  scheduledAt?: Date;
  startedAt?: Date | null;
  endedAt?: Date | null;
  notes?: string | null;
  diagnosis?: string | null;
  followUpRecommended?: boolean;
  cancellationReason?: string | null;
  idempotencyKey?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface PaymentOverrides {
  id?: string;
  consultationId?: string;
  patientId?: string;
  amount?: number;
  method?: PaymentMethod;
  status?: PaymentStatus;
  gatewayRef?: string | null;
  idempotencyKey?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface PrescriptionOverrides {
  id?: string;
  consultationId?: string;
  doctorId?: string;
  patientId?: string;
  medications?: unknown;
  notes?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

// ─── Default Values ─────────────────────────────────────────────────────────────

const NOW = new Date();
const TOMORROW = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);

// ─── Factory Functions ──────────────────────────────────────────────────────────

export function createTestUser(overrides: UserOverrides = {}): User {
  return {
    id: overrides.id ?? '01HXYZUSER000000000000001',
    email: overrides.email ?? 'test@example.com',
    passwordHash: overrides.passwordHash ?? '$2b$12$hashedpasswordvaluehere0000000000000000000',
    role: overrides.role ?? 'PATIENT',
    isActive: overrides.isActive ?? true,
    isMfaEnabled: overrides.isMfaEnabled ?? false,
    mfaSecret: overrides.mfaSecret ?? null,
    lastLoginAt: overrides.lastLoginAt ?? null,
    failedAttempts: overrides.failedAttempts ?? 0,
    lockedUntil: overrides.lockedUntil ?? null,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

export function createTestProfile(overrides: ProfileOverrides = {}): Profile {
  return {
    id: overrides.id ?? '01HXYZPROF000000000000001',
    userId: overrides.userId ?? '01HXYZUSER000000000000001',
    firstName: overrides.firstName ?? 'John',
    lastName: overrides.lastName ?? 'Doe',
    phone: overrides.phone ?? '+919876543210',
    dateOfBirth: overrides.dateOfBirth ?? new Date('1990-01-15'),
    gender: overrides.gender ?? 'MALE',
    address: overrides.address ?? null,
    avatarUrl: overrides.avatarUrl ?? null,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

export function createTestDoctor(overrides: DoctorOverrides = {}): Doctor {
  return {
    id: overrides.id ?? '01HXYZDOCT000000000000001',
    userId: overrides.userId ?? '01HXYZUSER000000000000002',
    specialization: overrides.specialization ?? 'Cardiology',
    licenseNumber: overrides.licenseNumber ?? 'MED-12345',
    experienceYears: overrides.experienceYears ?? 10,
    bio: overrides.bio ?? 'Experienced cardiologist',
    consultationFee: overrides.consultationFee ?? 50000,
    rating: overrides.rating ?? 4.5,
    totalReviews: overrides.totalReviews ?? 100,
    isVerified: overrides.isVerified ?? true,
    isActive: overrides.isActive ?? true,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

export function createTestSlot(overrides: SlotOverrides = {}): AvailabilitySlot {
  return {
    id: overrides.id ?? '01HXYSLOT000000000000001',
    doctorId: overrides.doctorId ?? '01HXYZDOCT000000000000001',
    date: overrides.date ?? TOMORROW,
    startTime: overrides.startTime ?? new Date(TOMORROW.getTime() + 10 * 60 * 60 * 1000),
    endTime: overrides.endTime ?? new Date(TOMORROW.getTime() + 10.5 * 60 * 60 * 1000),
    isBooked: overrides.isBooked ?? false,
    isBlocked: overrides.isBlocked ?? false,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

export function createTestConsultation(overrides: ConsultationOverrides = {}): Consultation {
  return {
    id: overrides.id ?? '01HXYZCONS000000000000001',
    patientId: overrides.patientId ?? '01HXYZUSER000000000000001',
    doctorId: overrides.doctorId ?? '01HXYZDOCT000000000000001',
    slotId: overrides.slotId ?? '01HXYSLOT000000000000001',
    status: overrides.status ?? 'SCHEDULED',
    scheduledAt: overrides.scheduledAt ?? TOMORROW,
    startedAt: overrides.startedAt ?? null,
    endedAt: overrides.endedAt ?? null,
    notes: overrides.notes ?? null,
    diagnosis: overrides.diagnosis ?? null,
    followUpRecommended: overrides.followUpRecommended ?? false,
    cancellationReason: overrides.cancellationReason ?? null,
    idempotencyKey: overrides.idempotencyKey ?? null,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

export function createTestPayment(overrides: PaymentOverrides = {}): Payment {
  return {
    id: overrides.id ?? '01HXYPAYM000000000000001',
    consultationId: overrides.consultationId ?? '01HXYZCONS000000000000001',
    patientId: overrides.patientId ?? '01HXYZUSER000000000000001',
    amount: overrides.amount ?? 50000,
    method: overrides.method ?? 'UPI',
    status: overrides.status ?? 'PENDING',
    gatewayRef: overrides.gatewayRef ?? null,
    idempotencyKey: overrides.idempotencyKey ?? null,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

export function createTestPrescription(overrides: PrescriptionOverrides = {}): Prescription {
  return {
    id: overrides.id ?? '01HXYPREX000000000000001',
    consultationId: overrides.consultationId ?? '01HXYZCONS000000000000001',
    doctorId: overrides.doctorId ?? '01HXYZUSER000000000000002',
    patientId: overrides.patientId ?? '01HXYZUSER000000000000001',
    medications: overrides.medications ?? [
      { name: 'Paracetamol', dosage: '500mg', frequency: 'Twice daily', duration: '7 days' },
    ],
    notes: overrides.notes ?? 'Take after meals',
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
  };
}

// ─── Mock PrismaService ─────────────────────────────────────────────────────────

type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export function createMockPrismaService(): Record<string, jest.Mock> {
  return {
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $transaction: jest.fn(),
    $on: jest.fn(),
    $use: jest.fn(),
    $queryRaw: jest.fn(),
    $queryRawUnsafe: jest.fn(),
    $executeRaw: jest.fn(),
    $executeRawUnsafe: jest.fn(),

    // Models
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    profile: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    doctor: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    availabilitySlot: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    consultation: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    payment: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    prescription: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    auditLog: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
  };
}

// ─── Mock Cache (from @nestjs/cache-manager) ─────────────────────────────────────

export function createMockCache(): { get: jest.Mock; set: jest.Mock; del: jest.Mock; reset: jest.Mock } {
  return {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
    reset: jest.fn().mockResolvedValue(undefined),
  };
}

// ─── Mock Queue (from bullmq) ───────────────────────────────────────────────────

export function createMockQueue(): { add: jest.Mock; name: string } {
  return {
    add: jest.fn().mockResolvedValue({ id: 'test-job-id' }),
    name: 'test-queue',
  };
}

// ─── Testing Module Helper ──────────────────────────────────────────────────────

interface ModuleOverride {
  token: string | symbol;
  useValue: unknown;
}

export async function createTestingModule(
  overrides: ModuleOverride[],
  imports: (typeof import('*.module').Module)[]
): Promise<TestingModule> {
  const moduleMetadata = {
    imports: imports as never[],
    providers: overrides.map((o) => ({
      provide: o.token,
      useValue: o.useValue,
    })),
  };

  return Test.createTestingModule(moduleMetadata).compile();
}