import {
  Controller,
  Get,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOkResponse,
  ApiNotFoundResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { User, Profile, UserRole } from '@prisma/client';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { CurrentUser, RequireRoles } from '@/common/decorators/roles.decorator';
import type { JwtPayload } from '@/common/interfaces';
import { UserService, UserProfileDto, UserListItem, PaginatedResponse } from './user.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { ChangeRoleDto } from './dto/change-role.dto';

@ApiTags('Users')
@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  // ─── Current User Endpoints ──────────────────────────────────────────────────

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get current authenticated user profile' })
  @ApiOkResponse({ description: 'Current user profile returned successfully' })
  @ApiUnauthorizedResponse()
  async getCurrentUser(
    @CurrentUser() user: JwtPayload,
  ): Promise<UserProfileDto> {
    return this.userService.findById(user.sub);
  }

  @Patch('me/profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update current authenticated user profile' })
  @ApiOkResponse({ description: 'Profile updated successfully' })
  @ApiUnauthorizedResponse()
  @ApiNotFoundResponse({ description: 'User not found' })
  async updateOwnProfile(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateProfileDto,
  ): Promise<Profile> {
    return this.userService.updateProfile(user.sub, dto);
  }

  // ─── Admin Endpoints ─────────────────────────────────────────────────────────

  @Get()
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'List all users (admin only)' })
  @ApiOkResponse({ description: 'Paginated list of users' })
  @ApiForbiddenResponse({ description: 'Insufficient permissions' })
  async listUsers(
    @Query() query: ListUsersQueryDto,
  ): Promise<PaginatedResponse<UserListItem>> {
    return this.userService.listUsers(query);
  }

  @Patch(':id/deactivate')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Deactivate a user account (admin only)' })
  @ApiOkResponse({ description: 'User deactivated successfully' })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiConflictResponse({ description: 'User is already deactivated' })
  @ApiForbiddenResponse({ description: 'Insufficient permissions' })
  async deactivateUser(
    @CurrentUser() admin: JwtPayload,
    @Param('id') userId: string,
  ): Promise<void> {
    return this.userService.deactivateUser(admin.sub, userId);
  }

  @Patch(':id/activate')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Reactivate a user account (admin only)' })
  @ApiOkResponse({ description: 'User activated successfully' })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiConflictResponse({ description: 'User is already active' })
  @ApiForbiddenResponse({ description: 'Insufficient permissions' })
  async activateUser(
    @CurrentUser() admin: JwtPayload,
    @Param('id') userId: string,
  ): Promise<void> {
    return this.userService.activateUser(admin.sub, userId);
  }

  @Patch(':id/role')
  @RequireRoles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Change a user role (super-admin only)' })
  @ApiOkResponse({ description: 'User role changed successfully' })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiConflictResponse({ description: 'User already has the specified role' })
  @ApiForbiddenResponse({ description: 'Insufficient permissions' })
  async changeUserRole(
    @CurrentUser() admin: JwtPayload,
    @Param('id') userId: string,
    @Body() dto: ChangeRoleDto,
  ): Promise<Omit<User, 'passwordHash'>> {
    return this.userService.changeUserRole(admin.sub, userId, dto.role);
  }
}