import {
  Body,
  Controller,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { User } from '@prisma/client';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from '@/common/decorators/roles.decorator';
import { Idempotent } from '@/common/decorators/idempotency.decorator';
import { IdempotencyGuard } from '@/common/guards/idempotency.guard';
import type { JwtPayload, TokenPair } from '@/common/interfaces';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { VerifyMfaDto } from './dto/verify-mfa.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiOperation({ summary: 'Register a new user account' })
  @ApiResponse({ status: 201, description: 'User registered successfully' })
  @ApiResponse({ status: 409, description: 'Email already registered' })
  async register(
    @Body() dto: RegisterDto,
  ): Promise<{ user: User; tokens: TokenPair }> {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(200)
  @Idempotent()
  @UseGuards(IdempotencyGuard)
  @ApiOperation({
    summary: 'Authenticate with email and password',
    description:
      'Returns user and token pair. If MFA is enabled, include a 6-digit mfaToken. Without it, returns 401 MFA_REQUIRED.',
  })
  @ApiResponse({ status: 200, description: 'Authentication successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials or MFA required' })
  @ApiResponse({ status: 403, description: 'Account locked' })
  async login(
    @Body() dto: LoginDto,
  ): Promise<{ user: User; tokens: TokenPair }> {
    return this.authService.login(dto.email, dto.password, dto.mfaToken);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate access and refresh tokens' })
  @ApiResponse({ status: 200, description: 'Tokens rotated successfully' })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refreshTokens(
    @Body() dto: RefreshTokenDto,
  ): Promise<TokenPair> {
    return this.authService.refreshTokens(dto.userId, dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Logout (invalidate current session)' })
  @ApiResponse({ status: 200, description: 'Logged out successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async logout(@CurrentUser() _user: JwtPayload): Promise<{ message: string }> {
    // Token blacklisting will be implemented via Redis in production.
    // For now, the client discards the token on the frontend.
    void _user;
    return { message: 'Logged out successfully' };
  }

  @Patch('password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Change the authenticated user password' })
  @ApiResponse({ status: 200, description: 'Password changed successfully' })
  @ApiResponse({ status: 400, description: 'Current password is incorrect' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async changePassword(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePasswordDto,
  ): Promise<{ message: string }> {
    await this.authService.changePassword(user.sub, dto);
    return { message: 'Password changed successfully' };
  }

  @Post('mfa/enable')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Enable MFA for the current user',
    description:
      'Generates a new TOTP secret and QR code. The user must then call /auth/mfa/verify-setup with a valid TOTP to complete activation.',
  })
  @ApiResponse({
    status: 201,
    description: 'MFA setup initiated — scan QR code with an authenticator app',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async enableMfa(
    @CurrentUser() user: JwtPayload,
  ): Promise<{ secret: string; qrCodeUrl: string }> {
    return this.authService.enableMfa(user.sub);
  }

  @Post('mfa/verify-setup')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete MFA setup by verifying a TOTP token',
    description:
      'After calling /auth/mfa/enable, scan the QR code and submit a valid 6-digit token here. Returns one-time backup codes.',
  })
  @ApiResponse({
    status: 201,
    description: 'MFA enabled — backup codes returned',
  })
  @ApiResponse({ status: 400, description: 'Invalid TOTP token' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async verifyMfaSetup(
    @CurrentUser() user: JwtPayload,
    @Body() dto: VerifyMfaDto,
  ): Promise<{ backupCodes: string[] }> {
    return this.authService.verifyMfaSetup(user.sub, dto.token);
  }

  @Post('mfa/disable')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Disable MFA for the current user',
    description: 'Requires a valid TOTP token to confirm the action.',
  })
  @ApiResponse({ status: 200, description: 'MFA disabled successfully' })
  @ApiResponse({ status: 400, description: 'Invalid TOTP token or MFA not enabled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async disableMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: VerifyMfaDto,
  ): Promise<{ message: string }> {
    await this.authService.disableMfa(user.sub, dto.token);
    return { message: 'MFA disabled successfully' };
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Verify an MFA token for login',
    description:
      'Used when the login endpoint returns MFA_REQUIRED. Provide the userId and a valid 6-digit TOTP to complete authentication.',
  })
  @ApiResponse({ status: 200, description: 'MFA verified — tokens returned' })
  @ApiResponse({ status: 400, description: 'Invalid TOTP token' })
  @ApiResponse({ status: 401, description: 'User not found or invalid credentials' })
  async verifyMfa(
    @Body('userId') userId: string,
    @Body() dto: VerifyMfaDto,
  ): Promise<{ user: User; tokens: TokenPair }> {
    return this.authService.verifyMfaForLogin(userId, dto.token);
  }
}