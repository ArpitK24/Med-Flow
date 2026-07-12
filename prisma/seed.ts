/**
 * Amrutam Telemedicine — Database Seed Script
 *
 * Populates the database with realistic seed data:
 *  - 1 SUPER_ADMIN with profile
 *  - 3 DOCTORs with profiles and doctor records
 *  - 10 PATIENTs with profiles
 *  - Availability slots (next 14 days, 2 per day per doctor)
 *  - 5 sample consultations (mixed statuses)
 *  - 2 sample prescriptions
 *  - Sample payments
 *
 * Usage: npx ts-node prisma/seed.ts
 *        npm run prisma:seed
 */

import { PrismaClient, UserRole, ConsultationStatus, PaymentStatus, PaymentMethod } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const BCRYPT_ROUNDS = 10;
const DEFAULT_PASSWORD = 'SeedPass123!';

// ─── Helpers ────────────────────────────────────────────────────────────────────

async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

function log(message: string): void {
  console.log(`[seed] ${message}`);
}

function addDays(baseDate: Date, days: number): Date {
  const result = new Date(baseDate);
  result.setDate(result.getDate() + days);
  return result;
}

function setHours(date: Date, hours: number, minutes: number, seconds = 0, ms = 0): Date {
  const result = new Date(date);
  result.setHours(hours, minutes, seconds, ms);
  return result;
}

// ─── Seed Data ──────────────────────────────────────────────────────────────────

interface CreatedUser {
  id: string;
  email: string;
  role: UserRole;
}

const DOCTORS = [
  {
    email: 'dr.sharma@amrutam.com',
    profile: { firstName: 'Rajesh', lastName: 'Sharma', phone: '+919876543201', gender: 'Male', dateOfBirth: new Date('1975-03-15') },
    doctor: { specialization: 'Cardiology', licenseNumber: 'MED-KA-2010-1234', experienceYears: 14, bio: 'Senior cardiologist with 14 years of experience in interventional cardiology and cardiac rehabilitation.', consultationFee: 150000, rating: 4.8, totalReviews: 312, isVerified: true },
  },
  {
    email: 'dr.patel@amrutam.com',
    profile: { firstName: 'Ananya', lastName: 'Patel', phone: '+919876543202', gender: 'Female', dateOfBirth: new Date('1982-07-22') },
    doctor: { specialization: 'Dermatology', licenseNumber: 'MED-GJ-2015-5678', experienceYears: 9, bio: 'Board-certified dermatologist specialising in clinical and cosmetic dermatology.', consultationFee: 120000, rating: 4.5, totalReviews: 189, isVerified: true },
  },
  {
    email: 'dr.gupta@amrutam.com',
    profile: { firstName: 'Vikram', lastName: 'Gupta', phone: '+919876543203', gender: 'Male', dateOfBirth: new Date('1980-11-08') },
    doctor: { specialization: 'General Medicine', licenseNumber: 'MED-MH-2012-9012', experienceYears: 12, bio: 'General physician with expertise in internal medicine, diabetes management, and preventive healthcare.', consultationFee: 80000, rating: 4.2, totalReviews: 425, isVerified: true },
  },
];

const PATIENTS = [
  { email: 'patient1@example.com', profile: { firstName: 'Priya', lastName: 'Mehta', phone: '+919812345601', gender: 'Female', dateOfBirth: new Date('1990-05-10') } },
  { email: 'patient2@example.com', profile: { firstName: 'Arun', lastName: 'Reddy', phone: '+919812345602', gender: 'Male', dateOfBirth: new Date('1985-09-25') } },
  { email: 'patient3@example.com', profile: { firstName: 'Sneha', lastName: 'Kulkarni', phone: '+919812345603', gender: 'Female', dateOfBirth: new Date('1995-01-18') } },
  { email: 'patient4@example.com', profile: { firstName: 'Ravi', lastName: 'Nair', phone: '+919812345604', gender: 'Male', dateOfBirth: new Date('1978-12-03') } },
  { email: 'patient5@example.com', profile: { firstName: 'Meera', lastName: 'Iyer', phone: '+919812345605', gender: 'Female', dateOfBirth: new Date('1992-06-30') } },
  { email: 'patient6@example.com', profile: { firstName: 'Suresh', lastName: 'Joshi', phone: '+919812345606', gender: 'Male', dateOfBirth: new Date('1988-04-14') } },
  { email: 'patient7@example.com', profile: { firstName: 'Kavitha', lastName: 'Rao', phone: '+919812345607', gender: 'Female', dateOfBirth: new Date('1998-08-07') } },
  { email: 'patient8@example.com', profile: { firstName: 'Deepak', lastName: 'Singh', phone: '+919812345608', gender: 'Male', dateOfBirth: new Date('1983-02-28') } },
  { email: 'patient9@example.com', profile: { firstName: 'Anita', lastName: 'Das', phone: '+919812345609', gender: 'Female', dateOfBirth: new Date('1993-10-12') } },
  { email: 'patient10@example.com', profile: { firstName: 'Rahul', lastName: 'Verma', phone: '+919812345610', gender: 'Male', dateOfBirth: new Date('1991-07-19') } },
];

// ─── Main Seed Function ────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('Starting database seed...');

  const passwordHash = await hashPassword(DEFAULT_PASSWORD);
  log(`Password hash generated (rounds: ${BCRYPT_ROUNDS})`);

  // ── 1. Create SUPER_ADMIN ──────────────────────────────────────────────────
  log('Creating SUPER_ADMIN...');
  const adminUser = await prisma.user.create({
    data: {
      email: 'admin@amrutam.com',
      passwordHash,
      role: UserRole.SUPER_ADMIN,
      profile: {
        create: {
          firstName: 'System',
          lastName: 'Administrator',
          phone: '+919900000000',
          gender: 'Male',
          dateOfBirth: new Date('1985-01-01'),
        },
      },
    },
  });
  log(`  ✓ Created admin: ${adminUser.email} (${adminUser.id})`);

  // ── 2. Create DOCTORs ─────────────────────────────────────────────────────
  log('Creating DOCTORs...');
  const doctorUsers: CreatedUser[] = [];
  const doctorRecords: Array<{ id: string; userId: string }> = [];

  for (const doc of DOCTORS) {
    const user = await prisma.user.create({
      data: {
        email: doc.email,
        passwordHash,
        role: UserRole.DOCTOR,
        isActive: true,
        profile: {
          create: doc.profile,
        },
        doctor: {
          create: doc.doctor,
        },
      },
      include: { doctor: true },
    });

    doctorUsers.push({ id: user.id, email: user.email, role: user.role });
    if (user.doctor) {
      doctorRecords.push({ id: user.doctor.id, userId: user.id });
    }
    log(`  ✓ Created doctor: ${doc.profile.firstName} ${doc.profile.lastName} (${doc.doctor.specialization})`);
  }

  // ── 3. Create PATIENTs ────────────────────────────────────────────────────
  log('Creating PATIENTs...');
  const patientUsers: CreatedUser[] = [];

  for (const pat of PATIENTS) {
    const user = await prisma.user.create({
      data: {
        email: pat.email,
        passwordHash,
        role: UserRole.PATIENT,
        isActive: true,
        profile: {
          create: pat.profile,
        },
      },
    });

    patientUsers.push({ id: user.id, email: user.email, role: user.role });
  }
  log(`  ✓ Created ${patientUsers.length} patients`);

  // ── 4. Create availability slots ──────────────────────────────────────────
  log('Creating availability slots (next 14 days, 2 slots/day/doctor)...');
  let slotCount = 0;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
    const slotDate = addDays(today, dayOffset);

    // Skip Sundays
    if (slotDate.getDay() === 0) {
      continue;
    }

    for (const docRecord of doctorRecords) {
      // Morning slot: 10:00 - 10:30
      const morningStart = setHours(slotDate, 10, 0);
      const morningEnd = setHours(slotDate, 10, 30);

      await prisma.availabilitySlot.create({
        data: {
          doctorId: docRecord.id,
          date: slotDate,
          startTime: morningStart,
          endTime: morningEnd,
          isBooked: false,
          isBlocked: false,
        },
      });
      slotCount++;

      // Afternoon slot: 15:00 - 15:30
      const afternoonStart = setHours(slotDate, 15, 0);
      const afternoonEnd = setHours(slotDate, 15, 30);

      await prisma.availabilitySlot.create({
        data: {
          doctorId: docRecord.id,
          date: slotDate,
          startTime: afternoonStart,
          endTime: afternoonEnd,
          isBooked: false,
          isBlocked: false,
        },
      });
      slotCount++;
    }
  }
  log(`  ✓ Created ${slotCount} availability slots`);

  // ── 5. Create sample consultations ────────────────────────────────────────
  log('Creating sample consultations...');

  // Get some slots to book for consultations
  const availableSlots = await prisma.availabilitySlot.findMany({
    where: { isBooked: false },
    take: 5,
    orderBy: { startTime: 'asc' },
  });

  const consultationConfigs = [
    { patientIdx: 0, doctorIdx: 0, slotIdx: 0, status: ConsultationStatus.COMPLETED, daysAgo: 3, notes: 'Patient reports chest pain during exercise. ECG normal. Advised stress test.', diagnosis: 'Suspected angina' },
    { patientIdx: 1, doctorIdx: 1, slotIdx: 1, status: ConsultationStatus.IN_PROGRESS, daysAgo: 0, notes: 'Follow-up for eczema treatment.', diagnosis: null },
    { patientIdx: 2, doctorIdx: 2, slotIdx: 2, status: ConsultationStatus.SCHEDULED, daysAgo: -2, notes: null, diagnosis: null },
    { patientIdx: 3, doctorIdx: 0, slotIdx: 3, status: ConsultationStatus.CANCELLED, daysAgo: 1, notes: 'Patient requested cancellation due to travel.', diagnosis: null, cancellationReason: 'Patient unable to attend' },
    { patientIdx: 4, doctorIdx: 2, slotIdx: 4, status: ConsultationStatus.COMPLETED, daysAgo: 7, notes: 'Routine check-up. Blood pressure slightly elevated. Lifestyle modifications advised.', diagnosis: 'Mild hypertension' },
  ];

  const createdConsultations: Array<{ id: string; patientId: string; doctorId: string }> = [];

  for (const config of consultationConfigs) {
    const slot = availableSlots[config.slotIdx];
    if (!slot) {
      log(`  ✗ Skipping consultation — no slot available at index ${config.slotIdx}`);
      continue;
    }

    const patientId = patientUsers[config.patientIdx]?.id;
    const doctorUser = doctorUsers[config.doctorIdx];
    const doctor = doctorRecords[config.doctorIdx];

    if (!patientId || !doctorUser || !doctor) {
      log(`  ✗ Skipping consultation — missing patient or doctor`);
      continue;
    }

    const scheduledAt = config.daysAgo <= 0
      ? addDays(today, Math.abs(config.daysAgo))
      : addDays(today, -config.daysAgo);

    const startedAt = config.status === ConsultationStatus.IN_PROGRESS || config.status === ConsultationStatus.COMPLETED
      ? addDays(scheduledAt, 0)
      : null;
    const endedAt = config.status === ConsultationStatus.COMPLETED
      ? setHours(scheduledAt, scheduledAt.getHours() + 1)
      : null;

    // Mark slot as booked
    await prisma.availabilitySlot.update({
      where: { id: slot.id },
      data: { isBooked: true },
    });

    const consultation = await prisma.consultation.create({
      data: {
        patientId,
        doctorId: doctor.id,
        slotId: slot.id,
        status: config.status,
        scheduledAt,
        startedAt,
        endedAt,
        notes: config.notes,
        diagnosis: config.diagnosis,
        cancellationReason: config.cancellationReason || null,
      },
    });

    createdConsultations.push({
      id: consultation.id,
      patientId,
      doctorId: doctorUser.id,
    });

    const statusLabel = config.status;
    log(`  ✓ Created consultation (${statusLabel}): ${patientUsers[config.patientIdx]?.email} with ${DOCTORS[config.doctorIdx].profile.firstName} ${DOCTORS[config.doctorIdx].profile.lastName}`);
  }

  // ── 6. Create sample prescriptions ────────────────────────────────────────
  log('Creating sample prescriptions...');

  const prescriptionConfigs = [
    {
      consultationIdx: 0, // Completed consultation with Dr. Sharma (Cardiology)
      medications: [
        { name: 'Aspirin', dosage: '75mg', frequency: 'Once daily', duration: '30 days', instructions: 'Take after breakfast' },
        { name: 'Atorvastatin', dosage: '20mg', frequency: 'Once daily at bedtime', duration: '30 days', instructions: 'Avoid grapefruit juice' },
      ],
      notes: 'Follow up in 2 weeks with stress test results. Reduce salt intake.',
    },
    {
      consultationIdx: 4, // Completed consultation with Dr. Gupta (General Medicine)
      medications: [
        { name: 'Amlodipine', dosage: '5mg', frequency: 'Once daily', duration: '30 days', instructions: 'Take in the morning' },
        { name: 'Lisinopril', dosage: '10mg', frequency: 'Once daily', duration: '30 days', instructions: 'Monitor blood pressure weekly' },
        { name: 'Diet plan', dosage: 'DASH diet', frequency: 'Daily', duration: 'Ongoing', instructions: 'Low sodium, high potassium diet. 150 min exercise per week.' },
      ],
      notes: 'Lifestyle modifications: reduce sodium to <2g/day, regular exercise, maintain healthy weight. Review in 4 weeks.',
    },
  ];

  for (const config of prescriptionConfigs) {
    const consultation = createdConsultations[config.consultationIdx];
    if (!consultation) {
      log(`  ✗ Skipping prescription — no consultation at index ${config.consultationIdx}`);
      continue;
    }

    await prisma.prescription.create({
      data: {
        consultationId: consultation.id,
        doctorId: consultation.doctorId,
        patientId: consultation.patientId,
        medications: config.medications,
        notes: config.notes,
      },
    });

    log(`  ✓ Created prescription for consultation ${config.consultationIdx + 1}`);
  }

  // ── 7. Create sample payments ─────────────────────────────────────────────
  log('Creating sample payments...');

  const paymentConfigs = [
    { consultationIdx: 0, method: PaymentMethod.UPI, status: PaymentStatus.COMPLETED },
    { consultationIdx: 1, method: PaymentMethod.CARD, status: PaymentStatus.COMPLETED },
    { consultationIdx: 2, method: PaymentMethod.NET_BANKING, status: PaymentStatus.PENDING },
    { consultationIdx: 4, method: PaymentMethod.WALLET, status: PaymentStatus.COMPLETED },
  ];

  // Consultation 3 was cancelled — create a REFUNDED payment
  paymentConfigs.push({ consultationIdx: 3, method: PaymentMethod.UPI, status: PaymentStatus.REFUNDED });

  for (const config of paymentConfigs) {
    const consultation = createdConsultations[config.consultationIdx];
    if (!consultation) {
      log(`  ✗ Skipping payment — no consultation at index ${config.consultationIdx}`);
      continue;
    }

    // Look up the doctor's fee based on consultation's doctorId
    const doctorRecord = doctorRecords.find((d) => d.userId === consultation.doctorId);
    const doctorData = DOCTORS[doctorRecords.indexOf(doctorRecord!)];
    const amount = doctorData?.doctor.consultationFee ?? 100000;

    await prisma.payment.create({
      data: {
        consultationId: consultation.id,
        patientId: consultation.patientId,
        amount,
        method: config.method,
        status: config.status,
        gatewayRef: config.status !== PaymentStatus.PENDING
          ? `TXN_${Date.now()}_${Math.random().toString(36).substring(2, 8).toUpperCase()}`
          : null,
      },
    });

    log(`  ✓ Created payment (${config.status}) for consultation ${config.consultationIdx + 1}: ₹${amount / 100}`);
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log('Seed completed successfully!');
  log(`  Admin:      admin@amrutam.com / ${DEFAULT_PASSWORD}`);
  log(`  Doctors:    ${doctorUsers.length} created`);
  log(`  Patients:   ${patientUsers.length} created`);
  log(`  Slots:      ${slotCount} created`);
  log(`  Consultations: ${createdConsultations.length} created`);
  log(`  Prescriptions: ${prescriptionConfigs.length} created`);
  log(`  Payments:   ${paymentConfigs.length} created`);
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
}

// ─── Run ────────────────────────────────────────────────────────────────────────

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[seed] Fatal error: ${message}`);
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });