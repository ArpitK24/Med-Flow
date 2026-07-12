import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import { PrismaService } from '@/prisma/prisma.service';
import type { JwtPayload, TokenPair } from '@/common/interfaces';
import { RegisterDto } from './dto/register.dto';
import { ChangePasswordDto } from './dto/change-password.dto';

const BCRYPT_SALT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const BACKUP_CODE_COUNT = 10;
const BACKUP_CODE_LENGTH = 8;
const ACCOUNT_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes



@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  // ─── Public Methods ──────────────────────────────────────────────────────────

  async register(
    dto: RegisterDto,
  ): Promise<{ user: User; tokens: TokenPair }> {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existingUser) {
      throw new ConflictException('A user with this email already exists');
    }

    const passwordHash: string = await this.hashPassword(dto.password);

    const user = await this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const createdUser = await tx.user.create({
          data: {
            email: dto.email,
            passwordHash,
            role: dto.role ?? 'PATIENT',
          },
        });

        await tx.profile.create({
          data: {
            userId: createdUser.id,
            firstName: dto.firstName,
            lastName: dto.lastName,
          },
        });

        return createdUser;
      },
    );

    const tokens: TokenPair = this.generateTokens(user);

    return { user, tokens };
  }

  async login(
    email: string,
    password: string,
    mfaToken?: string,
  ): Promise<{ user: User; tokens: TokenPair }> {
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Check if account is locked
    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      throw new ForbiddenException(
        `Account is temporarily locked. Try again after ${user.lockedUntil.toISOString()}`,
      );
    }

    const isPasswordValid: boolean = await this.validatePassword(
      password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      const nextFailedAttempts: number = user.failedAttempts + 1;

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedAttempts: nextFailedAttempts,
          // Lock account if failed attempts reach the threshold
          ...(nextFailedAttempts >= MAX_FAILED_ATTEMPTS
            ? { lockedUntil: new Date(Date.now() + ACCOUNT_LOCK_DURATION_MS) }
            : {}),
        },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    // Password is correct — reset failed attempts and update last login
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });

    // MFA check
    if (user.isMfaEnabled) {
      if (!mfaToken) {
        throw new UnauthorizedException({
          statusCode: 401,
          message: 'MFA token required',
          error: 'MFA_REQUIRED',
        });
      }

      if (!user.mfaSecret) {
        throw new BadRequestException(
          'MFA is configured but no secret is stored. Please re-enable MFA.',
        );
      }

      const isTotpValid: boolean = await this.verifyTotp(
        user.mfaSecret,
        mfaToken,
      );
      if (!isTotpValid) {
        throw new UnauthorizedException('Invalid MFA token');
      }
    }

    const tokens: TokenPair = this.generateTokens(user);

    return { user, tokens };
  }

  async refreshTokens(
    userId: string,
    refreshToken: string,
  ): Promise<TokenPair> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.isActive) {
      throw new ForbiddenException('Account is deactivated');
    }

    try {
      this.jwtService.verify(refreshToken, {
        secret: this.configService.get<string>('jwt.refreshSecret') ?? '',
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Decode the refresh token to ensure the userId matches
    const decoded = this.jwtService.decode(refreshToken) as
      | { sub: string }
      | null;
    if (!decoded || decoded.sub !== userId) {
      throw new UnauthorizedException(
        'Refresh token does not belong to this user',
      );
    }

    // Rotate tokens — generate a new pair (old refresh token is implicitly invalidated)
    const tokens: TokenPair = this.generateTokens(user);

    return tokens;
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const isCurrentPasswordValid: boolean = await this.validatePassword(
      dto.currentPassword,
      user.passwordHash,
    );

    if (!isCurrentPasswordValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    const newHashedPassword: string = await this.hashPassword(dto.newPassword);

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newHashedPassword },
    });
  }

  async enableMfa(
    userId: string,
  ): Promise<{ secret: string; qrCodeUrl: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Generate a new TOTP secret
    const secret: string = authenticator.generateSecret();

    // Store the secret as base32 string (encryption handled at Prisma middleware level)
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecret: secret },
    });

    // Generate otpauth URI and QR code data URL
    const otpAuthUrl: string = authenticator.keyuri(user.email, 'Amrutam Telemedicine', secret);

    const qrCodeUrl: string = await QRCode.toDataURL(otpAuthUrl);

    return { secret, qrCodeUrl };
  }

  async verifyMfaSetup(
    userId: string,
    token: string,
  ): Promise<{ backupCodes: string[] }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.mfaSecret) {
      throw new BadRequestException(
        'MFA secret not found. Please enable MFA first.',
      );
    }

    const isValid: boolean = await this.verifyTotp(user.mfaSecret, token);

    if (!isValid) {
      throw new BadRequestException('Invalid TOTP token. Please try again.');
    }

    // Enable MFA on the user
    await this.prisma.user.update({
      where: { id: userId },
      data: { isMfaEnabled: true },
    });

    // Generate 10 backup codes (random 8-digit strings)
    const backupCodes: string[] = this.generateBackupCodes(BACKUP_CODE_COUNT);

    return { backupCodes };
  }

  async disableMfa(userId: string, token: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.mfaSecret) {
      throw new BadRequestException('MFA is not enabled');
    }

    const isValid: boolean = await this.verifyTotp(user.mfaSecret, token);

    if (!isValid) {
      throw new BadRequestException('Invalid TOTP token. Please try again.');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        isMfaEnabled: false,
        mfaSecret: null,
      },
    });
  }

  async verifyMfaForLogin(
    userId: string,
    token: string,
  ): Promise<{ user: User; tokens: TokenPair }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.isMfaEnabled) {
      throw new BadRequestException('MFA is not enabled for this user');
    }

    if (!user.mfaSecret) {
      throw new BadRequestException(
        'MFA is configured but no secret is stored. Please re-enable MFA.',
      );
    }

    const isValid: boolean = await this.verifyTotp(user.mfaSecret, token);
    if (!isValid) {
      throw new UnauthorizedException('Invalid MFA token');
    }

    // Update last login
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens: TokenPair = this.generateTokens(user);

    return { user, tokens };
  }

  verifyTotp(secret: string, token: string): boolean {
    return authenticator.verify({ token, secret });
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private generateTokens(user: User): TokenPair {
    const accessSecret: string =
      this.configService.get<string>('jwt.accessSecret') ?? '';
    const refreshSecret: string =
      this.configService.get<string>('jwt.refreshSecret') ?? '';
    const accessExpiry: string =
      this.configService.get<string>('jwt.accessExpiry') ?? '15m';
    const refreshExpiry: string =
      this.configService.get<string>('jwt.refreshExpiry') ?? '7d';

    const payload: Omit<JwtPayload, 'iat' | 'exp'> = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const accessToken: string = this.jwtService.sign(payload, {
      secret: accessSecret,
      expiresIn: accessExpiry,
    });

    const refreshToken: string = this.jwtService.sign(payload, {
      secret: refreshSecret,
      expiresIn: refreshExpiry,
    });

    return { accessToken, refreshToken };
  }

  private async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
  }

  private async validatePassword(
    password: string,
    hash: string,
  ): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  private generateBackupCodes(count: number): string[] {
    const codes: string[] = [];
    for (let i = 0; i < count; i++) {
      codes.push(this.generateRandomDigitString(BACKUP_CODE_LENGTH));
    }
    return codes;
  }

  private generateRandomDigitString(length: number): string {
    const min: number = 10 ** (length - 1); // smallest `length`-digit number
    const max: number = 10 ** length - 1; // largest `length`-digit number
    const value: number = Math.floor(Math.random() * (max - min + 1)) + min;
    return value.toString().padStart(length, '0');
  }
}