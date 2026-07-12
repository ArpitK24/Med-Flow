import { Injectable, Inject, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  getSkipValue,
  buildPaginationMeta,
} from '@/common/dto/pagination.dto';
import { SearchDoctorsQueryDto } from './dto/search-doctors-query.dto';
import { SearchPatientsQueryDto } from './dto/search-patients-query.dto';

// ─── Response Types ─────────────────────────────────────────────────────────────

export interface SearchResult {
  id: string;
  type: 'doctor' | 'patient';
  title: string;
  subtitle: string;
  metadata: Record<string, string | number | boolean | null>;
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

// ─── Cache TTL ──────────────────────────────────────────────────────────────────

const SEARCH_CACHE_TTL = 3 * 60 * 1000; // 3 minutes

// ─── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  async searchDoctors(
    query: SearchDoctorsQueryDto,
  ): Promise<PaginatedResponse<SearchResult>> {
    const cacheKey = this.buildCacheKey('doctors', query);

    try {
      const cached = await this.cache.get<PaginatedResponse<SearchResult>>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (cacheError) {
      this.logger.warn(
        `Cache read failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    const { page, limit, sortBy, sortOrder } = query;
    const skip = getSkipValue(page, limit);
    const orderBy: Prisma.DoctorOrderByWithRelationInput = {
      [sortBy ?? 'rating']: sortOrder ?? 'desc',
    };

    const { data, total } = await this.executeDoctorSearch(query, skip, limit, orderBy);

    const result: PaginatedResponse<SearchResult> = {
      data,
      meta: buildPaginationMeta(page, limit, total),
    };

    try {
      await this.cache.set(cacheKey, result, SEARCH_CACHE_TTL);
    } catch (cacheError) {
      this.logger.warn(
        `Cache write failed for key "${cacheKey}": ${this.stringifyError(cacheError)}`,
      );
    }

    return result;
  }

  async searchPatients(
    query: SearchPatientsQueryDto,
  ): Promise<PaginatedResponse<SearchResult>> {
    const { q, page, limit, sortBy, sortOrder } = query;
    const skip = getSkipValue(page, limit);

    const where: Prisma.UserWhereInput = {
      role: 'PATIENT',
      OR: [
        { profile: { firstName: { contains: q, mode: Prisma.QueryMode.insensitive } } },
        { profile: { lastName: { contains: q, mode: Prisma.QueryMode.insensitive } } },
        { email: { contains: q, mode: Prisma.QueryMode.insensitive } },
        { profile: { phone: { contains: q, mode: Prisma.QueryMode.insensitive } } },
      ],
    };

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          isActive: true,
          createdAt: true,
          profile: {
            select: {
              firstName: true,
              lastName: true,
              phone: true,
              avatarUrl: true,
            },
          },
        },
        orderBy: {
          [sortBy ?? 'createdAt']: sortOrder ?? 'desc',
        },
        skip,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    const data: SearchResult[] = users.map((user) => ({
      id: user.id,
      type: 'patient' as const,
      title: `${user.profile?.firstName ?? ''} ${user.profile?.lastName ?? ''}`.trim() || user.email,
      subtitle: user.email,
      metadata: {
        phone: user.profile?.phone ?? null,
        isActive: user.isActive,
        joinedAt: user.createdAt.toISOString(),
        avatarUrl: user.profile?.avatarUrl ?? null,
      },
    }));

    return {
      data,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private buildCacheKey(type: string, query: object): string {
    const parts: string[] = ['search', type];
    for (const [key, value] of Object.entries(query).sort(([a], [b]) => a.localeCompare(b))) {
      if (value !== undefined && value !== null) {
        parts.push(`${key}:${value}`);
      }
    }
    return parts.join('|');
  }

  private async executeDoctorSearch(
    query: SearchDoctorsQueryDto,
    skip: number,
    take: number,
    orderBy: Prisma.DoctorOrderByWithRelationInput,
  ): Promise<{ data: SearchResult[]; total: number }> {
    const { q, specialization, minRating, maxFee, availableDate } = query;

    const where: Prisma.DoctorWhereInput = {
      isActive: true,
      OR: [
        { specialization: { contains: q, mode: Prisma.QueryMode.insensitive } },
        { bio: { contains: q, mode: Prisma.QueryMode.insensitive } },
        {
          user: {
            profile: {
              OR: [
                { firstName: { contains: q, mode: Prisma.QueryMode.insensitive } },
                { lastName: { contains: q, mode: Prisma.QueryMode.insensitive } },
              ],
            },
          },
        },
      ],
      ...(specialization && {
        specialization: { contains: specialization, mode: Prisma.QueryMode.insensitive },
      }),
      ...(minRating !== undefined && { rating: { gte: minRating } }),
      ...(maxFee !== undefined && { consultationFee: { lte: maxFee } }),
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
          user: {
            select: {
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
        take,
      }),
      this.prisma.doctor.count({ where }),
    ]);

    const data: SearchResult[] = doctors.map((doctor) => ({
      id: doctor.id,
      type: 'doctor' as const,
      title: `${doctor.user.profile?.firstName ?? ''} ${doctor.user.profile?.lastName ?? ''}`.trim() || doctor.specialization,
      subtitle: doctor.specialization,
      metadata: {
        experienceYears: doctor.experienceYears,
        consultationFee: doctor.consultationFee,
        rating: doctor.rating,
        totalReviews: doctor.totalReviews,
        isVerified: doctor.isVerified,
        avatarUrl: doctor.user.profile?.avatarUrl ?? null,
      },
    }));

    return { data, total };
  }

  private stringifyError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}