import { Injectable, Inject, NotFoundException, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { Prisma, Doctor, AvailabilitySlot } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  getSkipValue,
  buildPaginationMeta,
} from '@/common/dto/pagination.dto';
import { DoctorListQueryDto } from './dto/doctor-list-query.dto';
import { UpdateDoctorProfileDto } from './dto/update-doctor-profile.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

export interface DoctorWithProfile {
  id: string;
  userId: string;
  specialization: string;
  licenseNumber: string;
  experienceYears: number;
  bio: string | null;
  consultationFee: number;
  rating: number;
  totalReviews: number;
  isVerified: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    email: string;
    role: string;
    isActive: boolean;
    profile: {
      id: string;
      firstName: string;
      lastName: string;
      phone: string | null;
      avatarUrl: string | null;
    } | null;
  };
}

export interface DoctorListItem {
  id: string;
  specialization: string;
  experienceYears: number;
  bio: string | null;
  consultationFee: number;
  rating: number;
  totalReviews: number;
  isVerified: boolean;
  isActive: boolean;
  user: {
    id: string;
    profile: {
      firstName: string;
      lastName: string;
      avatarUrl: string | null;
    } | null;
  };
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

// ─── Cache TTL constants (in milliseconds) ─────────────────────────────────────

const DOCTOR_LIST_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const AVAILABILITY_CACHE_TTL = 2 * 60 * 1000; // 2 minutes

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class DoctorService {
  private readonly logger = new Logger(DoctorService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  async findAll(
    query: DoctorListQueryDto,
  ): Promise<PaginatedResponse<DoctorListItem>> {
    const { page, limit, sortBy, sortOrder, specialization, minRating, availableDate } =
      query;
    const skip = getSkipValue(page, limit);

    const cacheKey = this.buildDoctorCacheKey(query);

    try {
      const cached = await this.cache.get<PaginatedResponse<DoctorListItem>>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (cacheError) {
      this.logger.warn(
        `Cache read failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    const where: Prisma.DoctorWhereInput = {
      isActive: true,
      ...(specialization && {
        specialization: {
          contains: specialization,
          mode: Prisma.QueryMode.insensitive,
        },
      }),
      ...(minRating !== undefined && { rating: { gte: minRating } }),
      ...(availableDate && {
        availabilitySlots: {
          some: {
            date: new Date(availableDate),
            isBooked: false,
            isBlocked: false,
          },
        },
      }),
    };

    const orderBy: Prisma.DoctorOrderByWithRelationInput = {
      [sortBy ?? 'createdAt']: sortOrder ?? 'desc',
    };

    const [doctors, total] = await Promise.all([
      this.prisma.doctor.findMany({
        where,
        select: {
          id: true,
          specialization: true,
          experienceYears: true,
          bio: true,
          consultationFee: true,
          rating: true,
          totalReviews: true,
          isVerified: true,
          isActive: true,
          user: {
            select: {
              id: true,
              profile: {
                select: {
                  firstName: true,
                  lastName: true,
                  avatarUrl: true,
                },
              },
            },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.doctor.count({ where }),
    ]);

    const data: DoctorListItem[] = doctors.map((doctor) => ({
      id: doctor.id,
      specialization: doctor.specialization,
      experienceYears: doctor.experienceYears,
      bio: doctor.bio,
      consultationFee: doctor.consultationFee,
      rating: doctor.rating,
      totalReviews: doctor.totalReviews,
      isVerified: doctor.isVerified,
      isActive: doctor.isActive,
      user: {
        id: doctor.user.id,
        profile: doctor.user.profile
          ? {
              firstName: doctor.user.profile.firstName,
              lastName: doctor.user.profile.lastName,
              avatarUrl: doctor.user.profile.avatarUrl,
            }
          : null,
      },
    }));

    const result: PaginatedResponse<DoctorListItem> = {
      data,
      meta: buildPaginationMeta(page, limit, total),
    };

    try {
      await this.cache.set(cacheKey, result, DOCTOR_LIST_CACHE_TTL);
    } catch (cacheError) {
      this.logger.warn(
        `Cache write failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    return result;
  }

  async findById(id: string): Promise<DoctorWithProfile> {
    const doctor = await this.prisma.doctor.findUnique({
      where: { id, isActive: true },
      select: {
        id: true,
        userId: true,
        specialization: true,
        licenseNumber: true,
        experienceYears: true,
        bio: true,
        consultationFee: true,
        rating: true,
        totalReviews: true,
        isVerified: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            isActive: true,
            profile: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                phone: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    });

    if (!doctor) {
      throw new NotFoundException(`Doctor with id "${id}" not found`);
    }

    return doctor as DoctorWithProfile;
  }

  async getAvailability(
    doctorId: string,
    dateFrom: Date,
    dateTo: Date,
  ): Promise<AvailabilitySlot[]> {
    await this.assertDoctorExists(doctorId);

    const cacheKey = `doctor:${doctorId}:availability:${dateFrom.toISOString()}:${dateTo.toISOString()}`;

    try {
      const cached = await this.cache.get<AvailabilitySlot[]>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (cacheError) {
      this.logger.warn(
        `Cache read failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    const slots = await this.prisma.availabilitySlot.findMany({
      where: {
        doctorId,
        date: { gte: dateFrom, lte: dateTo },
        isBooked: false,
        isBlocked: false,
      },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    });

    try {
      await this.cache.set(cacheKey, slots, AVAILABILITY_CACHE_TTL);
    } catch (cacheError) {
      this.logger.warn(
        `Cache write failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    return slots;
  }

  async findByUserId(userId: string): Promise<{ id: string } | null> {
    return this.prisma.doctor.findUnique({
      where: { userId },
      select: { id: true },
    });
  }

  async updateDoctorProfile(
    doctorId: string,
    dto: UpdateDoctorProfileDto,
  ): Promise<Doctor> {
    const doctor = await this.prisma.doctor.findUnique({
      where: { id: doctorId },
    });

    if (!doctor) {
      throw new NotFoundException(`Doctor with id "${doctorId}" not found`);
    }

    const updated = await this.prisma.doctor.update({
      where: { id: doctorId },
      data: {
        specialization: dto.specialization,
        bio: dto.bio ?? doctor.bio,
        consultationFee: dto.consultationFee,
        experienceYears: dto.experienceYears,
      },
    });

    return updated;
  }

  async getSlots(
    doctorId: string,
    date: Date,
  ): Promise<AvailabilitySlot[]> {
    await this.assertDoctorExists(doctorId);

    return this.prisma.availabilitySlot.findMany({
      where: {
        doctorId,
        date,
      },
      orderBy: { startTime: 'asc' },
    });
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private buildDoctorCacheKey(query: DoctorListQueryDto): string {
    const { page, limit, sortBy, sortOrder, specialization, minRating, availableDate } =
      query;
    const parts: string[] = ['doctors:list'];
    parts.push(`p:${page}`);
    parts.push(`l:${limit}`);
    parts.push(`s:${sortBy}`);
    parts.push(`o:${sortOrder}`);
    if (specialization) parts.push(`spec:${specialization}`);
    if (minRating !== undefined) parts.push(`r:${minRating}`);
    if (availableDate) parts.push(`d:${availableDate}`);
    return parts.join('|');
  }

  private async assertDoctorExists(doctorId: string): Promise<void> {
    const count = await this.prisma.doctor.count({
      where: { id: doctorId, isActive: true },
    });
    if (count === 0) {
      throw new NotFoundException(`Doctor with id "${doctorId}" not found`);
    }
  }

  private stringifyError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}