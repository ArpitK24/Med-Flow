import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { Prisma, User, Profile, UserRole } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  getSkipValue,
  buildPaginationMeta,
} from '@/common/dto/pagination.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ListUsersQueryDto } from './dto/list-users-query.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

export interface UserProfileDto {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  isMfaEnabled: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  profile: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    dateOfBirth: Date | null;
    gender: string | null;
    address: Prisma.JsonValue | null;
    avatarUrl: string | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
}

export interface UserListItem {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  profile: {
    firstName: string;
    lastName: string;
    phone: string | null;
    avatarUrl: string | null;
  } | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class UserService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<UserProfileDto> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { profile: true },
    });

    if (!user) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    return this.excludePasswordHash(user) as UserProfileDto;
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<Profile> {
    const existingProfile = await this.prisma.profile.findUnique({
      where: { userId },
    });

    if (existingProfile) {
      const updated = await this.prisma.profile.update({
        where: { userId },
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          ...(dto.phone !== undefined && { phone: dto.phone }),
          ...(dto.dateOfBirth !== undefined && {
            dateOfBirth: new Date(dto.dateOfBirth),
          }),
          ...(dto.gender !== undefined && { gender: dto.gender }),
          ...(dto.address !== undefined && {
            address: dto.address as Prisma.InputJsonValue,
          }),
          ...(dto.avatarUrl !== undefined && { avatarUrl: dto.avatarUrl }),
        },
      });
      return updated;
    }

    const created = await this.prisma.profile.create({
      data: {
        userId,
        firstName: dto.firstName,
        lastName: dto.lastName,
        ...(dto.phone !== undefined && { phone: dto.phone }),
        ...(dto.dateOfBirth !== undefined && {
          dateOfBirth: new Date(dto.dateOfBirth),
        }),
        ...(dto.gender !== undefined && { gender: dto.gender }),
        ...(dto.address !== undefined && {
          address: dto.address as Prisma.InputJsonValue,
        }),
        ...(dto.avatarUrl !== undefined && { avatarUrl: dto.avatarUrl }),
      },
    });
    return created;
  }

  async listUsers(
    query: ListUsersQueryDto,
  ): Promise<PaginatedResponse<UserListItem>> {
    const { page, limit, sortBy, sortOrder, role, isActive, search } = query;
    const skip = getSkipValue(page, limit);

    // Build the WHERE clause dynamically
    const where: Prisma.UserWhereInput = {
      ...(role !== undefined && { role }),
      ...(isActive !== undefined && { isActive }),
      ...(search && {
        OR: [
          { email: { contains: search, mode: Prisma.QueryMode.insensitive } },
          { profile: { firstName: { contains: search, mode: Prisma.QueryMode.insensitive } } },
          { profile: { lastName: { contains: search, mode: Prisma.QueryMode.insensitive } } },
        ],
      }),
    };

    // Validate sort field against allowed fields
    const allowedSortFields: readonly (keyof Prisma.UserOrderByWithRelationInput)[] = [
      'email',
      'role',
      'isActive',
      'createdAt',
      'updatedAt',
    ] as const;

    const resolvedSortBy = allowedSortFields.includes(
      sortBy as (typeof allowedSortFields)[number],
    )
      ? sortBy
      : 'createdAt';

    const sortKey: keyof Prisma.UserOrderByWithRelationInput = resolvedSortBy
      ? (resolvedSortBy as keyof Prisma.UserOrderByWithRelationInput)
      : 'createdAt';

    const orderBy: Prisma.UserOrderByWithRelationInput = {
      [sortKey]: sortOrder ?? 'desc',
    };

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          profile: {
            select: {
              firstName: true,
              lastName: true,
              phone: true,
              avatarUrl: true,
            },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    const data: UserListItem[] = users.map((user) => ({
      id: user.id,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      profile: user.profile
        ? {
            firstName: user.profile.firstName,
            lastName: user.profile.lastName,
            phone: user.profile.phone,
            avatarUrl: user.profile.avatarUrl,
          }
        : null,
    }));

    return {
      data,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async deactivateUser(adminId: string, userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    if (!user.isActive) {
      throw new ConflictException(`User with id "${userId}" is already deactivated`);
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { isActive: false },
    });
  }

  async activateUser(adminId: string, userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    if (user.isActive) {
      throw new ConflictException(`User with id "${userId}" is already active`);
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { isActive: true },
    });
  }

  async changeUserRole(
    adminId: string,
    userId: string,
    role: UserRole,
  ): Promise<Omit<User, 'passwordHash'>> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new NotFoundException(`User with id "${userId}" not found`);
    }

    if (user.role === role) {
      throw new ConflictException(
        `User with id "${userId}" already has role "${role}"`,
      );
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: { role },
    });

    return this.excludePasswordHash(updatedUser);
  }

  private excludePasswordHash(
    user: User & { profile?: Profile | null },
  ): Omit<User, 'passwordHash'> & { profile?: Profile | null } {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { passwordHash: _excluded, ...userWithoutPassword } = user;
    return userWithoutPassword;
  }
}