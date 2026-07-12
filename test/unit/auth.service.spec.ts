import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { AuthService } from '@/auth/auth.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RegisterDto } from '@/auth/dto/register.dto';
import { ChangePasswordDto } from '@/auth/dto/change-password.dto';
import { createMockPrismaService, createTestUser, createTestProfile } from '../../helpers/test-utils';

// ─── Mock bcryptjs ───────────────────────────────────────────────────────────────

jest.mock('bcryptjs', () => ({
  hash: jest.fn().mockResolvedValue('$2b$12$mockedhashvalue0000000000000000000000'),
  compare: jest.fn().mockImplementation((password: string, _hash: string) => {
    return Promise.resolve(password === 'ValidP@ssw0rd' || password === 'OldP@ssw0rd');
  }),
}));

jest.mock('otplib', () => {
  const mockVerify = jest.fn();
  return {
    TOTP: jest.fn().mockImplementation(() => ({ verify: mockVerify })),
    generateSecret: jest.fn().mockReturnValue('JBSWY3DPEHPK3PXP'),
    generateURI: jest.fn().mockReturnValue('otpauth://totp/Amrutam:email?secret=JBSWY3DPEHPK3PXP&issuer=Amrutam+Telemedicine'),
    NobleCryptoPlugin: jest.fn(),
    ScureBase32Plugin: jest.fn(),
  };
});

jest.mock('qrcode', () => ({
  toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,mockqrcode'),
}));

import bcrypt from 'bcryptjs';
import * as otplib from 'otplib';
import * as QRCode from 'qrcode';

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('AuthService', () => {
  let service: AuthService;
  let prisma: Record<string, jest.Mock>;
  let jwtService: { sign: jest.Mock; verify: jest.Mock; decode: jest.Mock };
  let configService: { get: jest.Mock };

  const mockTotpVerify = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();

    // Setup otplib mock chain
    const mockTotpInstance = { verify: mockTotpVerify };
    (otplib.TOTP as unknown as jest.Mock).mockImplementation(() => mockTotpInstance);

    prisma = createMockPrismaService();
    jwtService = {
      sign: jest.fn().mockImplementation((payload, _options) => {
        if (_options?.secret === 'test-refresh-secret') {
          return 'mock-refresh-token';
        }
        return 'mock-access-token';
      }),
      verify: jest.fn(),
      decode: jest.fn(),
    };
    configService = {
      get: jest.fn((key: string) => {
        const configMap: Record<string, string> = {
          'jwt.accessSecret': 'test-access-secret',
          'jwt.refreshSecret': 'test-refresh-secret',
          'jwt.accessExpiry': '15m',
          'jwt.refreshExpiry': '7d',
        };
        return configMap[key] ?? '';
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  // ─── Register Tests ──────────────────────────────────────────────────────────

  describe('register', () => {
    const registerDto: RegisterDto = {
      email: 'newuser@example.com',
      password: 'SecureP@ssw0rd',
      firstName: 'John',
      lastName: 'Doe',
    };

    it('should register a new user successfully', async () => {
      const newUser = createTestUser({ email: registerDto.email });
      const newProfile = createTestProfile({ userId: newUser.id });

      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: {
            create: jest.fn().mockResolvedValue(newUser),
          },
          profile: {
            create: jest.fn().mockResolvedValue(newProfile),
          },
        };
        return callback(tx as never);
      });

      const result = await service.register(registerDto);

      expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: registerDto.email } });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(result.user).toEqual(newUser);
      expect(result.tokens).toEqual({
        accessToken: 'mock-access-token',
        refreshToken: 'mock-refresh-token',
      });
    });

    it('should throw ConflictException when email already exists', async () => {
      const existingUser = createTestUser({ email: registerDto.email });
      prisma.user.findUnique.mockResolvedValue(existingUser);

      await expect(service.register(registerDto)).rejects.toThrow(ConflictException);
      await expect(service.register(registerDto)).rejects.toThrow('A user with this email already exists');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('should hash the password before storing', async () => {
      const newUser = createTestUser({ email: registerDto.email });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: {
            create: jest.fn().mockImplementation((data: Record<string, unknown>) => {
              expect(data.data.passwordHash).toBe('$2b$12$mockedhashvalue0000000000000000000000');
              return Promise.resolve(newUser);
            }),
          },
          profile: { create: jest.fn().mockResolvedValue({}) },
        };
        return callback(tx as never);
      });

      await service.register(registerDto);

      expect(bcrypt.hash).toHaveBeenCalledWith(registerDto.password, 12);
    });

    it('should use PATIENT role by default when role is not provided', async () => {
      const newUser = createTestUser({ email: registerDto.email, role: 'PATIENT' });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: {
            create: jest.fn().mockImplementation((data: Record<string, unknown>) => {
              expect(data.data.role).toBe('PATIENT');
              return Promise.resolve(newUser);
            }),
          },
          profile: { create: jest.fn().mockResolvedValue({}) },
        };
        return callback(tx as never);
      });

      await service.register(registerDto);
    });

    it('should use provided role when specified', async () => {
      const dto: RegisterDto = { ...registerDto, role: 'DOCTOR' };
      const newUser = createTestUser({ email: registerDto.email, role: 'DOCTOR' });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: {
            create: jest.fn().mockImplementation((data: Record<string, unknown>) => {
              expect(data.data.role).toBe('DOCTOR');
              return Promise.resolve(newUser);
            }),
          },
          profile: { create: jest.fn().mockResolvedValue({}) },
        };
        return callback(tx as never);
      });

      await service.register(dto);
    });

    it('should create both user and profile in a single transaction', async () => {
      const newUser = createTestUser({ email: registerDto.email });
      const newProfile = createTestProfile({ userId: newUser.id });
      let txUserCreateCalled = false;
      let txProfileCreateCalled = false;

      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: {
            create: jest.fn().mockImplementation(() => {
              txUserCreateCalled = true;
              return Promise.resolve(newUser);
            }),
          },
          profile: {
            create: jest.fn().mockImplementation(() => {
              txProfileCreateCalled = true;
              return Promise.resolve(newProfile);
            }),
          },
        };
        return callback(tx as never);
      });

      await service.register(registerDto);

      expect(txUserCreateCalled).toBe(true);
      expect(txProfileCreateCalled).toBe(true);
    });

    it('should generate both access and refresh tokens', async () => {
      const newUser = createTestUser({ email: registerDto.email });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: { create: jest.fn().mockResolvedValue(newUser) },
          profile: { create: jest.fn().mockResolvedValue({}) },
        };
        return callback(tx as never);
      });

      const result = await service.register(registerDto);

      expect(jwtService.sign).toHaveBeenCalledTimes(2);
      expect(result.tokens.accessToken).toBe('mock-access-token');
      expect(result.tokens.refreshToken).toBe('mock-refresh-token');
    });

    it('should include correct payload in generated tokens', async () => {
      const newUser = createTestUser({ email: registerDto.email });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: { create: jest.fn().mockResolvedValue(newUser) },
          profile: { create: jest.fn().mockResolvedValue({}) },
        };
        return callback(tx as never);
      });

      await service.register(registerDto);

      expect(jwtService.sign).toHaveBeenCalledWith(
        { sub: newUser.id, email: newUser.email, role: newUser.role },
        { secret: 'test-access-secret', expiresIn: '15m' },
      );
      expect(jwtService.sign).toHaveBeenCalledWith(
        { sub: newUser.id, email: newUser.email, role: newUser.role },
        { secret: 'test-refresh-secret', expiresIn: '7d' },
      );
    });

    it('should throw error on weak password (handled by DTO validation, but service handles hashing)', async () => {
      // The service itself does not validate password strength; that is handled
      // by the RegisterDto class-validator decorators. This test verifies the
      // service still hashes whatever password it receives.
      const weakDto: RegisterDto = {
        email: 'weak@example.com',
        password: 'weak',
        firstName: 'Test',
        lastName: 'User',
      };
      const newUser = createTestUser({ email: weakDto.email });
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (callback: (tx: Record<string, jest.Mock>) => Promise<User>) => {
        const tx = {
          user: { create: jest.fn().mockResolvedValue(newUser) },
          profile: { create: jest.fn().mockResolvedValue({}) },
        };
        return callback(tx as never);
      });

      // Service does not reject weak passwords — DTO validation does
      const result = await service.register(weakDto);
      expect(result.user).toEqual(newUser);
    });
  });

  // ─── Login Tests ─────────────────────────────────────────────────────────────

  describe('login', () => {
    it('should login successfully with valid credentials', async () => {
      const user = createTestUser({ email: 'patient@example.com' });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);

      const result = await service.login('patient@example.com', 'ValidP@ssw0rd');

      expect(result.user).toEqual(user);
      expect(result.tokens).toEqual({
        accessToken: 'mock-access-token',
        refreshToken: 'mock-refresh-token',
      });
    });

    it('should throw UnauthorizedException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.login('nonexistent@example.com', 'ValidP@ssw0rd'))
        .rejects.toThrow(UnauthorizedException);
      await expect(service.login('nonexistent@example.com', 'ValidP@ssw0rd'))
        .rejects.toThrow('Invalid email or password');
    });

    it('should throw UnauthorizedException when password is wrong', async () => {
      const user = createTestUser({ email: 'patient@example.com' });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, failedAttempts: 1 });

      await expect(service.login('patient@example.com', 'WrongP@ssw0rd'))
        .rejects.toThrow(UnauthorizedException);
    });

    it('should increment failedAttempts on wrong password', async () => {
      const user = createTestUser({ email: 'patient@example.com', failedAttempts: 3 });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, failedAttempts: 4 });

      await expect(service.login('patient@example.com', 'WrongP@ssw0rd'))
        .rejects.toThrow(UnauthorizedException);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { failedAttempts: 4 },
      });
    });

    it('should lock account when failed attempts reach threshold', async () => {
      const user = createTestUser({ email: 'patient@example.com', failedAttempts: 4 });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockImplementation((args: Record<string, unknown>) => {
        const data = args.data as Record<string, unknown>;
        if (data.lockedUntil) return Promise.resolve({ ...user, failedAttempts: 5, lockedUntil: data.lockedUntil });
        return Promise.resolve({ ...user, failedAttempts: 5 });
      });

      await expect(service.login('patient@example.com', 'WrongP@ssw0rd'))
        .rejects.toThrow(UnauthorizedException);

      const updateCall = prisma.user.update.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(updateCall.data.failedAttempts).toBe(5);
      expect(updateCall.data.lockedUntil).toBeInstanceOf(Date);
    });

    it('should throw ForbiddenException when account is locked', async () => {
      const futureDate = new Date(Date.now() + 15 * 60 * 1000);
      const user = createTestUser({
        email: 'locked@example.com',
        lockedUntil: futureDate,
        failedAttempts: 5,
      });
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.login('locked@example.com', 'ValidP@ssw0rd'))
        .rejects.toThrow(ForbiddenException);
      await expect(service.login('locked@example.com', 'ValidP@ssw0rd'))
        .rejects.toThrow('Account is temporarily locked');
    });

    it('should reset failedAttempts and update lastLoginAt on successful login', async () => {
      const user = createTestUser({ email: 'patient@example.com', failedAttempts: 2 });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({
        ...user,
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: expect.any(Date),
      });

      await service.login('patient@example.com', 'ValidP@ssw0rd');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: {
          failedAttempts: 0,
          lockedUntil: null,
          lastLoginAt: expect.any(Date),
        },
      });
    });

    it('should throw UnauthorizedException with MFA_REQUIRED error when MFA enabled but no token provided', async () => {
      const user = createTestUser({ email: 'mfa@example.com', isMfaEnabled: true, mfaSecret: 'SECRET' });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);

      try {
        await service.login('mfa@example.com', 'ValidP@ssw0rd');
        fail('Expected UnauthorizedException');
      } catch (error: unknown) {
        expect(error).toBeInstanceOf(UnauthorizedException);
        const response = (error as UnauthorizedException).getResponse();
        expect(response).toEqual({
          statusCode: 401,
          message: 'MFA token required',
          error: 'MFA_REQUIRED',
        });
      }
    });

    it('should login with MFA when valid token is provided', async () => {
      const user = createTestUser({ email: 'mfa@example.com', isMfaEnabled: true, mfaSecret: 'SECRET' });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);
      mockTotpVerify.mockReturnValue({ valid: true });

      const result = await service.login('mfa@example.com', 'ValidP@ssw0rd', '123456');

      expect(result.user).toEqual(user);
      expect(result.tokens.accessToken).toBe('mock-access-token');
    });

    it('should throw UnauthorizedException when MFA token is invalid', async () => {
      const user = createTestUser({ email: 'mfa@example.com', isMfaEnabled: true, mfaSecret: 'SECRET' });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);
      mockTotpVerify.mockReturnValue({ valid: false });

      await expect(service.login('mfa@example.com', 'ValidP@ssw0rd', '000000'))
        .rejects.toThrow(UnauthorizedException);
      await expect(service.login('mfa@example.com', 'ValidP@ssw0rd', '000000'))
        .rejects.toThrow('Invalid MFA token');
    });

    it('should throw BadRequestException when MFA enabled but no secret stored', async () => {
      const user = createTestUser({
        email: 'mfa@example.com',
        isMfaEnabled: true,
        mfaSecret: null,
      });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);

      await expect(service.login('mfa@example.com', 'ValidP@ssw0rd', '123456'))
        .rejects.toThrow(BadRequestException);
      await expect(service.login('mfa@example.com', 'ValidP@ssw0rd', '123456'))
        .rejects.toThrow('MFA is configured but no secret is stored');
    });
  });

  // ─── Refresh Tokens Tests ───────────────────────────────────────────────────

  describe('refreshTokens', () => {
    it('should return new token pair on valid refresh', async () => {
      const user = createTestUser({ id: '01HXYZUSER000000000000001' });
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockReturnValue({ sub: '01HXYZUSER000000000000001' });
      jwtService.decode.mockReturnValue({ sub: '01HXYZUSER000000000000001' });

      const result = await service.refreshTokens('01HXYZUSER000000000000001', 'valid-refresh-token');

      expect(result.accessToken).toBe('mock-access-token');
      expect(result.refreshToken).toBe('mock-refresh-token');
      expect(jwtService.verify).toHaveBeenCalledWith('valid-refresh-token', {
        secret: 'test-refresh-secret',
      });
    });

    it('should throw UnauthorizedException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.refreshTokens('nonexistent-id', 'token'))
        .rejects.toThrow(UnauthorizedException);
      await expect(service.refreshTokens('nonexistent-id', 'token'))
        .rejects.toThrow('User not found');
    });

    it('should throw ForbiddenException when user is deactivated', async () => {
      const user = createTestUser({ isActive: false });
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.refreshTokens(user.id, 'token'))
        .rejects.toThrow(ForbiddenException);
      await expect(service.refreshTokens(user.id, 'token'))
        .rejects.toThrow('Account is deactivated');
    });

    it('should throw UnauthorizedException when refresh token is invalid', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockImplementation(() => {
        throw new Error('jwt malformed');
      });

      await expect(service.refreshTokens(user.id, 'invalid-token'))
        .rejects.toThrow(UnauthorizedException);
      await expect(service.refreshTokens(user.id, 'invalid-token'))
        .rejects.toThrow('Invalid or expired refresh token');
    });

    it('should throw UnauthorizedException when refresh token is expired', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockImplementation(() => {
        throw new Error('jwt expired');
      });

      await expect(service.refreshTokens(user.id, 'expired-token'))
        .rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException when token sub does not match userId', async () => {
      const user = createTestUser({ id: 'user-001' });
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockReturnValue({ sub: 'user-001' });
      jwtService.decode.mockReturnValue({ sub: 'different-user-id' });

      await expect(service.refreshTokens('user-001', 'mismatched-token'))
        .rejects.toThrow(UnauthorizedException);
      await expect(service.refreshTokens('user-001', 'mismatched-token'))
        .rejects.toThrow('Refresh token does not belong to this user');
    });

    it('should throw UnauthorizedException when decoded token is null', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockReturnValue({ sub: user.id });
      jwtService.decode.mockReturnValue(null);

      await expect(service.refreshTokens(user.id, 'some-token'))
        .rejects.toThrow(UnauthorizedException);
    });

    it('should generate rotated tokens on successful refresh', async () => {
      const user = createTestUser({ id: 'user-001' });
      prisma.user.findUnique.mockResolvedValue(user);
      jwtService.verify.mockReturnValue({ sub: 'user-001' });
      jwtService.decode.mockReturnValue({ sub: 'user-001' });

      const result = await service.refreshTokens('user-001', 'valid-token');

      expect(jwtService.sign).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        accessToken: 'mock-access-token',
        refreshToken: 'mock-refresh-token',
      });
    });
  });

  // ─── Change Password Tests ──────────────────────────────────────────────────

  describe('changePassword', () => {
    const changeDto: ChangePasswordDto = {
      currentPassword: 'OldP@ssw0rd',
      newPassword: 'NewSecureP@ssw0rd',
    };

    it('should change password successfully', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, passwordHash: 'new-hash' });

      await service.changePassword(user.id, changeDto);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { passwordHash: '$2b$12$mockedhashvalue0000000000000000000000' },
      });
    });

    it('should throw UnauthorizedException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.changePassword('nonexistent-id', changeDto))
        .rejects.toThrow(UnauthorizedException);
    });

    it('should throw BadRequestException when current password is incorrect', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.changePassword(user.id, { currentPassword: 'WrongP@ssw0rd', newPassword: 'NewSecureP@ssw0rd' }))
        .rejects.toThrow(BadRequestException);
      await expect(service.changePassword(user.id, { currentPassword: 'WrongP@ssw0rd', newPassword: 'NewSecureP@ssw0rd' }))
        .rejects.toThrow('Current password is incorrect');
    });

    it('should hash the new password before storing', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue(user);

      await service.changePassword(user.id, changeDto);

      expect(bcrypt.hash).toHaveBeenCalledWith('NewSecureP@ssw0rd', 12);
    });

    it('should not update password if current password validation fails', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);

      try {
        await service.changePassword(user.id, { currentPassword: 'WrongP@ssw0rd', newPassword: 'NewSecureP@ssw0rd' });
      } catch {
        // expected
      }

      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  // ─── MFA Tests ──────────────────────────────────────────────────────────────

  describe('enableMfa', () => {
    it('should enable MFA and return secret with QR code URL', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, mfaSecret: 'JBSWY3DPEHPK3PXP' });

      const result = await service.enableMfa(user.id);

      expect(otplib.generateSecret).toHaveBeenCalled();
      expect(otplib.generateURI).toHaveBeenCalledWith({
        strategy: 'totp',
        secret: 'JBSWY3DPEHPK3PXP',
        issuer: 'Amrutam Telemedicine',
        label: user.email,
      });
      expect(QRCode.toDataURL).toHaveBeenCalled();
      expect(result.secret).toBe('JBSWY3DPEHPK3PXP');
      expect(result.qrCodeUrl).toBe('data:image/png;base64,mockqrcode');
    });

    it('should throw UnauthorizedException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.enableMfa('nonexistent-id'))
        .rejects.toThrow(UnauthorizedException);
    });

    it('should store the MFA secret on the user', async () => {
      const user = createTestUser();
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, mfaSecret: 'JBSWY3DPEHPK3PXP' });

      await service.enableMfa(user.id);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { mfaSecret: 'JBSWY3DPEHPK3PXP' },
      });
    });
  });

  describe('verifyMfaSetup', () => {
    it('should verify MFA setup and return backup codes', async () => {
      const user = createTestUser({ mfaSecret: 'JBSWY3DPEHPK3PXP' });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, isMfaEnabled: true });
      mockTotpVerify.mockReturnValue({ valid: true });

      const result = await service.verifyMfaSetup(user.id, '123456');

      expect(result.backupCodes).toBeDefined();
      expect(Array.isArray(result.backupCodes)).toBe(true);
      expect(result.backupCodes).toHaveLength(10);
      result.backupCodes.forEach((code: string) => {
        expect(code).toHaveLength(8);
        expect(code).toMatch(/^\d{8}$/);
      });
    });

    it('should enable isMfaEnabled flag after verification', async () => {
      const user = createTestUser({ mfaSecret: 'JBSWY3DPEHPK3PXP', isMfaEnabled: false });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, isMfaEnabled: true });
      mockTotpVerify.mockReturnValue({ valid: true });

      await service.verifyMfaSetup(user.id, '123456');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { isMfaEnabled: true },
      });
    });

    it('should throw BadRequestException when MFA secret is not found', async () => {
      const user = createTestUser({ mfaSecret: null });
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.verifyMfaSetup(user.id, '123456'))
        .rejects.toThrow(BadRequestException);
      await expect(service.verifyMfaSetup(user.id, '123456'))
        .rejects.toThrow('MFA secret not found');
    });

    it('should throw BadRequestException when TOTP token is invalid', async () => {
      const user = createTestUser({ mfaSecret: 'JBSWY3DPEHPK3PXP' });
      prisma.user.findUnique.mockResolvedValue(user);
      mockTotpVerify.mockReturnValue({ valid: false });

      await expect(service.verifyMfaSetup(user.id, '000000'))
        .rejects.toThrow(BadRequestException);
      await expect(service.verifyMfaSetup(user.id, '000000'))
        .rejects.toThrow('Invalid TOTP token');
    });

    it('should throw UnauthorizedException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.verifyMfaSetup('nonexistent-id', '123456'))
        .rejects.toThrow(UnauthorizedException);
    });
  });

  describe('disableMfa', () => {
    it('should disable MFA successfully', async () => {
      const user = createTestUser({ mfaSecret: 'JBSWY3DPEHPK3PXP', isMfaEnabled: true });
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.user.update.mockResolvedValue({ ...user, isMfaEnabled: false, mfaSecret: null });
      mockTotpVerify.mockReturnValue({ valid: true });

      await service.disableMfa(user.id, '123456');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { isMfaEnabled: false, mfaSecret: null },
      });
    });

    it('should throw BadRequestException when MFA is not enabled', async () => {
      const user = createTestUser({ mfaSecret: null });
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.disableMfa(user.id, '123456'))
        .rejects.toThrow(BadRequestException);
      await expect(service.disableMfa(user.id, '123456'))
        .rejects.toThrow('MFA is not enabled');
    });

    it('should throw BadRequestException when TOTP token is invalid', async () => {
      const user = createTestUser({ mfaSecret: 'JBSWY3DPEHPK3PXP' });
      prisma.user.findUnique.mockResolvedValue(user);
      mockTotpVerify.mockReturnValue({ valid: false });

      await expect(service.disableMfa(user.id, '000000'))
        .rejects.toThrow(BadRequestException);
      await expect(service.disableMfa(user.id, '000000'))
        .rejects.toThrow('Invalid TOTP token');
    });

    it('should throw UnauthorizedException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.disableMfa('nonexistent-id', '123456'))
        .rejects.toThrow(UnauthorizedException);
    });
  });

  describe('verifyTotp', () => {
    it('should return true for a valid TOTP token', async () => {
      mockTotpVerify.mockReturnValue({ valid: true });

      const result = await service.verifyTotp('SECRET', '123456');

      expect(result).toBe(true);
    });

    it('should return false for an invalid TOTP token', async () => {
      mockTotpVerify.mockReturnValue({ valid: false });

      const result = await service.verifyTotp('SECRET', '000000');

      expect(result).toBe(false);
    });
  });
});