import {
  applyDecorators,
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { JwtPayload } from '../interfaces';
import { ROLES_KEY } from '../guards/roles.guard';
import { RolesGuard } from '../guards/roles.guard';

// JwtAuthGuard is provided by the auth module (src/auth/guards/jwt-auth.guard).
// This import is resolved once the auth module is created by the parallel agent.
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';

/**
 * Method decorator that combines JWT authentication, role-based authorization,
 * and Swagger Bearer Auth documentation.
 *
 * @param roles - One or more UserRole values required to access the endpoint
 *
 * @example
 * ```typescript
 * @RequireRoles(UserRole.ADMIN, UserRole.DOCTOR)
 * @Get('dashboard')
 * getDashboard() { ... }
 * ```
 */
export const RequireRoles = (...roles: UserRole[]): MethodDecorator =>
  applyDecorators(
    SetMetadata(ROLES_KEY, roles),
    UseGuards(JwtAuthGuard, RolesGuard),
    ApiBearerAuth('access-token'),
    ApiUnauthorizedResponse({
      description: 'Unauthorized - invalid or missing token, or insufficient role',
    }),
  );

/**
 * Custom parameter decorator that extracts the current authenticated user
 * from the request object (populated by JwtAuthGuard).
 *
 * @param data - Optional key of JwtPayload to extract a specific field
 * @returns The full JwtPayload object, or a specific field if `data` is provided
 *
 * @example
 * ```typescript
 * getProfile(@CurrentUser() user: JwtPayload) { ... }
 * getUserId(@CurrentUser('sub') userId: string) { ... }
 * getUserRole(@CurrentUser('role') role: string) { ... }
 * ```
 */
export const CurrentUser = createParamDecorator(
  (
    data: keyof JwtPayload | undefined,
    ctx: ExecutionContext,
  ): JwtPayload[keyof JwtPayload] | JwtPayload | undefined => {
    const request = ctx.switchToHttp().getRequest<{ user: JwtPayload }>();
    const user: JwtPayload | undefined = request.user;

    if (!user) {
      return undefined;
    }

    if (data) {
      return user[data];
    }

    return user;
  },
);