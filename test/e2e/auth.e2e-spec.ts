import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Reflector } from '@nestjs/core';
import * as request from 'supertest';
import { PrismaClient } from '@prisma/client';

import { AuthService } from '@/auth/auth.service';
import { AuthController } from '@/auth/auth.controller';
import { PrismaService } from '@/prisma/prisma.service';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/common/guards/roles.guard';
import { IdempotencyGuard } from '@/common/guards/idempotency.guard';
import { AllExceptionsFilter } from '@/common/filters/all-exceptions.filter';
import { ResponseTransformInterceptor } from '@/common/interceptors/response-transform.interceptor';
import { LoggingInterceptor } from '@/common/interceptors/logging.interceptor';
import { createTestUser, createTestProfile, createMockPrismaService } from '../helpers/test-utils';

// ─── Environment Setup ──────────────────────────────────────────────────────────

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test_db';
process.env.DATABASE_DIRECT_URL = 'postgresql://test:test@localhost:5432/test_db';

// ─── Mock bcryptjs ───────────────────────────────────────────────────────────────

jest.mock('bcryptjs', () => ({
  hash: jest.fn().mockResolvedValue('$2b$12$mockedhashvalue0000000000000000000000'),
  compare: jest.fn().mockImplementation((password: string, _hash: string) => {
    return Promise.resolve(password === 'ValidP@ssw0rd');
  }),
}));

jest.mock('otplib', () => {
  const mockVerify = jest.fn().mockReturnValue({ valid: true });
  return {
    TOTP: jest.fn().mockImplementation(() => ({ verify: mockVerify })),
    generateSecret: jest.fn().mockReturnValue('JBSWY3DPEHPK3PXP'),
    generateURI: jest.fn().mockReturnValue('otpauth://totp/Amrutam:test@test?secret=JBSWY3DPEHPK3PXP'),
    NobleCryptoPlugin: jest.fn(),
    ScureBase32Plugin: jest.fn(),
  };
});

jest.mock('qrcode', () => ({
  toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,mockqrcode'),
}));

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: Record<string, jest.Mock>;
  let jwtService: { sign: jest.Mock; verify: jest.Mock; decode: jest.Mock };

  const API_PREFIX = '/api/v1/auth';

  beforeAll(async () => {
    prisma = createMockPrismaService();
    jwtService = {
      sign: jest.fn().mockImplementation((_payload, options) => {
        if (options?.secret === 'test-refresh-secret') return 'mock-refresh-token';
        return 'mock-access-token';
      }),
      verify: jest.fn().mockReturnValue({ sub: '01HXYZUSER000000000000001' }),
      decode: jest.fn().mockReturnValue({ sub: '01HXYZUSER000000000000001' }),
    };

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
      controllers: [AuthController],
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        Reflector,
        RolesGuard,
        IdempotencyGuard,
        JwtAuthGuard,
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
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  // ─── POST /api/v1/auth/register ──────────────────────────────────────────────

  describe('POST /api/v1/auth/register', () => {
    const validRegisterBody = {
      email: 'newuser@example.com',
      password: 'SecureP@ssw0rd',
      firstName: 'John',
      lastName: 'Doe',
    };

    it('should register a new user and return 201', async () => {
      const newUser = createTestUser({ email: validRegisterBody.email });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<unknown>) => {
        const tx = {
          user: { create: jest.fn().mockResolvedValue(newUser) },
          profile: { create: jest.fn().mockResolvedValue(createTestProfile({ userId: newUser.id })) },
        };
        return callback(tx as never);
      });

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(validRegisterBody)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.user.email).toBe(validRegisterBody.email);
      expect(response.body.data.tokens).toBeDefined();
      expect(response.body.data.tokens.accessToken).toBe('mock-access-token');
      expect(response.body.data.tokens.refreshToken).toBe('mock-refresh-token');
    });

    it('should return 409 when email already exists', async () => {
      const existingUser = createTestUser({ email: validRegisterBody.email });
      prisma.user.findUnique.mockResolvedValue(existingUser);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(validRegisterBody)
        .expect(409);

      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toContain('already exists');
    });

    it('should return 400 for weak password (no uppercase)', async () => {
      const weakBody = { ...validRegisterBody, password: 'weakpassword1!' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(weakBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for weak password (no digit)', async () => {
      const weakBody = { ...validRegisterBody, password: 'WeakPassword!' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(weakBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for weak password (no special character)', async () => {
      const weakBody = { ...validRegisterBody, password: 'WeakPassword1' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(weakBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for password shorter than 8 characters', async () => {
      const shortBody = { ...validRegisterBody, password: 'Wp1!' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(shortBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for invalid email format', async () => {
      const invalidBody = { ...validRegisterBody, email: 'not-an-email' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(invalidBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 when firstName is missing', async () => {
      const noFirstName = { email: validRegisterBody.email, password: validRegisterBody.password, lastName: 'Doe' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(noFirstName)
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for unknown fields (forbidNonWhitelisted)', async () => {
      const extraFieldBody = { ...validRegisterBody, unknownField: 'value' };

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/register`)
        .send(extraFieldBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });
  });

  // ─── POST /api/v1/auth/login ─────────────────────────────────────────────────

  describe('POST /api/v1/auth/login', () => {
    const validLoginBody = {
      email: 'patient@example.com',
      password: 'ValidP@ssw0rd',
    };

    it('should login successfully and return 200', async () => {
      const user = createTestUser({ email: validLoginBody.email });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/login`)
        .set('X-Idempotency-Key', 'idem-login-001')
        .send(validLoginBody)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.user.email).toBe(validLoginBody.email);
      expect(response.body.data.tokens).toBeDefined();
    });

    it('should return 401 for wrong password', async () => {
      const user = createTestUser({ email: validLoginBody.email });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, failedAttempts: 1 });

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/login`)
        .set('X-Idempotency-Key', 'idem-login-002')
        .send({ email: validLoginBody.email, password: 'WrongP@ssw0rd' })
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 403 for locked account', async () => {
      const futureDate = new Date(Date.now() + 15 * 60 * 1000);
      const lockedUser = createTestUser({
        email: validLoginBody.email,
        lockedUntil: futureDate,
        failedAttempts: 5,
      });
      prisma.user.findUnique.mockResolvedValue(lockedUser);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/login`)
        .set('X-Idempotency-Key', 'idem-login-003')
        .send(validLoginBody)
        .expect(403);

      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('FORBIDDEN');
    });

    it('should return 401 when user does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/login`)
        .set('X-Idempotency-Key', 'idem-login-004')
        .send(validLoginBody)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for missing email field', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/login`)
        .set('X-Idempotency-Key', 'idem-login-005')
        .send({ password: 'ValidP@ssw0rd' })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for missing X-Idempotency-Key header (login uses Idempotent guard)', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/login`)
        .send(validLoginBody)
        .expect(400);

      expect(response.body.success).toBe(false);
    });
  });

  // ─── POST /api/v1/auth/refresh ──────────────────────────────────────────────

  describe('POST /api/v1/auth/refresh', () => {
    const validRefreshBody = {
      userId: '01HXYZUSER000000000000001',
      refreshToken: 'valid-refresh-token',
    };

    it('should refresh tokens successfully and return 200', async () => {
      const user = createTestUser({ id: validRefreshBody.userId });
      prisma.user.findUnique.mockResolvedValue(user);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send(validRefreshBody)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeDefined();
      expect(response.body.data.refreshToken).toBeDefined();
    });

    it('should return 401 for invalid refresh token', async () => {
      const user = createTestUser({ id: validRefreshBody.userId });
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockImplementation(() => {
        throw new Error('jwt malformed');
      });

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send(validRefreshBody)
        .expect(401);

      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
    });

    it('should return 401 for expired refresh token', async () => {
      const user = createTestUser({ id: validRefreshBody.userId });
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockImplementation(() => {
        throw new Error('jwt expired');
      });

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send(validRefreshBody)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 401 when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send(validRefreshBody)
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for missing userId field', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send({ refreshToken: 'some-token' })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 400 for missing refreshToken field', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send({ userId: '01HXYZUSER000000000000001' })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it('should return 403 when user is deactivated', async () => {
      const inactiveUser = createTestUser({ id: validRefreshBody.userId, isActive: false });
      prisma.user.findUnique.mockResolvedValue(inactiveUser);

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/refresh`)
        .send(validRefreshBody)
        .expect(403);

      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('FORBIDDEN');
    });
  });
});