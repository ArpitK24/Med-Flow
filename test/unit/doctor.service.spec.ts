import { Test, TestingModule } from '@nestjs/testing';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { NotFoundException } from '@nestjs/common';
import { DoctorService } from '@/doctor/doctor.service';
import type { DoctorListItem, PaginatedResponse } from '@/doctor/doctor.service';
import { PrismaService } from '@/prisma/prisma.service';
import { createMockPrismaService, createMockCache, createTestDoctor, createTestUser, createTestProfile, createTestSlot } from '../../helpers/test-utils';
import { DoctorListQueryDto } from '@/doctor/dto/doctor-list-query.dto';

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('DoctorService', () => {
  let service: DoctorService;
  let prisma: Record<string, jest.Mock>;
  let cache: { get: jest.Mock; set: jest.Mock; del: jest.Mock; reset: jest.Mock };

  const mockDoctor = createTestDoctor({
    id: '01HXYZDOCT000000000000001',
    userId: '01HXYZUSER000000000000002',
    specialization: 'Cardiology',
    experienceYears: 10,
    consultationFee: 50000,
    rating: 4.5,
    totalReviews: 100,
  });

  const mockUser = createTestUser({
    id: '01HXYZUSER000000000000002',
    email: 'doctor@example.com',
    role: 'DOCTOR',
  });

  const mockProfile = createTestProfile({
    id: '01HXYZPROF000000000000002',
    userId: '01HXYZUSER000000000000002',
    firstName: 'Dr',
    lastName: 'Heart',
    phone: '+919988776655',
    avatarUrl: 'https://cdn.example.com/avatar.jpg',
  });

  const mockDoctorWithUser = {
    ...mockDoctor,
    user: {
      id: mockUser.id,
      profile: {
        firstName: mockProfile.firstName,
        lastName: mockProfile.lastName,
        avatarUrl: mockProfile.avatarUrl,
      },
    },
  };

  const mockDoctorWithFullUser = {
    ...mockDoctor,
    user: {
      id: mockUser.id,
      email: mockUser.email,
      role: mockUser.role,
      isActive: mockUser.isActive,
      profile: mockProfile,
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma = createMockPrismaService();
    cache = createMockCache();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DoctorService,
        { provide: PrismaService, useValue: prisma },
        { provide: CACHE_MANAGER, useValue: cache },
      ],
    }).compile();

    service = module.get<DoctorService>(DoctorService);
  });

  // ─── findAll Tests ──────────────────────────────────────────────────────────

  describe('findAll', () => {
    function createDefaultQuery(): DoctorListQueryDto {
      return {
        page: 1,
        limit: 20,
        sortBy: 'createdAt',
        sortOrder: 'desc',
      };
    }

    it('should return paginated list of doctors without filters', async () => {
      const query = createDefaultQuery();
      const doctorList = [mockDoctorWithUser];
      const cachedResult: PaginatedResponse<DoctorListItem> = {
        data: doctorList.map((d) => ({
          id: d.id,
          specialization: d.specialization,
          experienceYears: d.experienceYears,
          bio: d.bio,
          consultationFee: d.consultationFee,
          rating: d.rating,
          totalReviews: d.totalReviews,
          isVerified: d.isVerified,
          isActive: d.isActive,
          user: {
            id: d.user.id,
            profile: d.user.profile ? {
              firstName: d.user.profile.firstName,
              lastName: d.user.profile.lastName,
              avatarUrl: d.user.profile.avatarUrl,
            } : null,
          },
        })),
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      };

      cache.get.mockResolvedValue(null);
      prisma.doctor.findMany.mockResolvedValue(doctorList);
      prisma.doctor.count.mockResolvedValue(1);

      const result = await service.findAll(query);

      expect(prisma.doctor.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isActive: true },
          skip: 0,
          take: 20,
        }),
      );
      expect(result.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
      expect(result.data).toHaveLength(1);
      expect(result.data[0].specialization).toBe('Cardiology');
    });

    it('should return cached result on cache hit', async () => {
      const query = createDefaultQuery();
      const cachedData: PaginatedResponse<DoctorListItem> = {
        data: [{
          id: 'cached-doctor-id',
          specialization: 'Dermatology',
          experienceYears: 5,
          bio: null,
          consultationFee: 30000,
          rating: 4.0,
          totalReviews: 50,
          isVerified: true,
          isActive: true,
          user: { id: 'user-id', profile: { firstName: 'Dr', lastName: 'Skin', avatarUrl: null } },
        }],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      };

      cache.get.mockResolvedValue(cachedData);

      const result = await service.findAll(query);

      expect(result).toEqual(cachedData);
      expect(prisma.doctor.findMany).not.toHaveBeenCalled();
      expect(prisma.doctor.count).not.toHaveBeenCalled();
    });

    it('should fallback to DB when cache throws', async () => {
      const query = createDefaultQuery();
      cache.get.mockRejectedValue(new Error('Redis down'));
      prisma.doctor.findMany.mockResolvedValue([]);
      prisma.doctor.count.mockResolvedValue(0);

      const result = await service.findAll(query);

      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
    });

    it('should filter by specialization', async () => {
      const query: DoctorListQueryDto = { ...createDefaultQuery(), specialization: 'Cardiology' };
      cache.get.mockResolvedValue(null);
      prisma.doctor.findMany.mockResolvedValue([mockDoctorWithUser]);
      prisma.doctor.count.mockResolvedValue(1);

      await service.findAll(query);

      const findManyCall = prisma.doctor.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(findManyCall.where.specialization).toEqual({
        contains: 'Cardiology',
        mode: 'insensitive',
      });
    });

    it('should filter by minRating', async () => {
      const query: DoctorListQueryDto = { ...createDefaultQuery(), minRating: 4.0 };
      cache.get.mockResolvedValue(null);
      prisma.doctor.findMany.mockResolvedValue([mockDoctorWithUser]);
      prisma.doctor.count.mockResolvedValue(1);

      await service.findAll(query);

      const findManyCall = prisma.doctor.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(findManyCall.where.rating).toEqual({ gte: 4.0 });
    });

    it('should filter by availableDate', async () => {
      const query: DoctorListQueryDto = { ...createDefaultQuery(), availableDate: '2025-07-01' };
      cache.get.mockResolvedValue(null);
      prisma.doctor.findMany.mockResolvedValue([mockDoctorWithUser]);
      prisma.doctor.count.mockResolvedValue(1);

      await service.findAll(query);

      const findManyCall = prisma.doctor.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(findManyCall.where.availabilitySlots).toEqual({
        some: {
          date: new Date('2025-07-01'),
          isBooked: false,
          isBlocked: false,
        },
      });
    });

    it('should cache the result after DB fetch', async () => {
      const query = createDefaultQuery();
      cache.get.mockResolvedValue(null);
      prisma.doctor.findMany.mockResolvedValue([mockDoctorWithUser]);
      prisma.doctor.count.mockResolvedValue(1);

      await service.findAll(query);

      expect(cache.set).toHaveBeenCalledWith(
        expect.stringContaining('doctors:list'),
        expect.objectContaining({ data: expect.arrayContaining([]) }),
        5 * 60 * 1000,
      );
    });

    it('should handle pagination correctly with page 2', async () => {
      const query: DoctorListQueryDto = { ...createDefaultQuery(), page: 2, limit: 10 };
      cache.get.mockResolvedValue(null);
      prisma.doctor.findMany.mockResolvedValue([]);
      prisma.doctor.count.mockResolvedValue(15);

      const result = await service.findAll(query);

      const findManyCall = prisma.doctor.findMany.mock.calls[0][0] as { skip: number; take: number };
      expect(findManyCall.skip).toBe(10);
      expect(findManyCall.take).toBe(10);
      expect(result.meta).toEqual({ page: 2, limit: 10, total: 15, totalPages: 2 });
    });

    it('should handle cache set failure gracefully', async () => {
      const query = createDefaultQuery();
      cache.get.mockResolvedValue(null);
      cache.set.mockRejectedValue(new Error('Redis write failed'));
      prisma.doctor.findMany.mockResolvedValue([mockDoctorWithUser]);
      prisma.doctor.count.mockResolvedValue(1);

      // Should not throw
      const result = await service.findAll(query);
      expect(result.data).toHaveLength(1);
    });
  });

  // ─── findById Tests ─────────────────────────────────────────────────────────

  describe('findById', () => {
    it('should return a doctor with full profile', async () => {
      prisma.doctor.findUnique.mockResolvedValue(mockDoctorWithFullUser);

      const result = await service.findById('01HXYZDOCT000000000000001');

      expect(result).toEqual(mockDoctorWithFullUser);
      expect(prisma.doctor.findUnique).toHaveBeenCalledWith({
        where: { id: '01HXYZDOCT000000000000001', isActive: true },
        select: expect.objectContaining({
          id: true,
          userId: true,
          specialization: true,
        }),
      });
    });

    it('should throw NotFoundException when doctor not found', async () => {
      prisma.doctor.findUnique.mockResolvedValue(null);

      await expect(service.findById('nonexistent-id'))
        .rejects.toThrow(NotFoundException);
      await expect(service.findById('nonexistent-id'))
        .rejects.toThrow('Doctor with id "nonexistent-id" not found');
    });

    it('should throw NotFoundException when doctor is inactive', async () => {
      prisma.doctor.findUnique.mockResolvedValue(null);

      await expect(service.findById('inactive-doctor-id'))
        .rejects.toThrow(NotFoundException);
    });
  });

  // ─── getAvailability Tests ───────────────────────────────────────────────────

  describe('getAvailability', () => {
    const dateFrom = new Date('2025-07-01');
    const dateTo = new Date('2025-07-07');
    const doctorId = '01HXYZDOCT000000000000001';

    it('should return available slots for a date range', async () => {
      const slots = [
        createTestSlot({ id: 'slot-1', doctorId, date: new Date('2025-07-01') }),
        createTestSlot({ id: 'slot-2', doctorId, date: new Date('2025-07-02') }),
      ];

      prisma.doctor.count.mockResolvedValue(1);
      cache.get.mockResolvedValue(null);
      prisma.availabilitySlot.findMany.mockResolvedValue(slots);

      const result = await service.getAvailability(doctorId, dateFrom, dateTo);

      expect(result).toEqual(slots);
      expect(prisma.availabilitySlot.findMany).toHaveBeenCalledWith({
        where: {
          doctorId,
          date: { gte: dateFrom, lte: dateTo },
          isBooked: false,
          isBlocked: false,
        },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      });
    });

    it('should return empty array when no slots available', async () => {
      prisma.doctor.count.mockResolvedValue(1);
      cache.get.mockResolvedValue(null);
      prisma.availabilitySlot.findMany.mockResolvedValue([]);

      const result = await service.getAvailability(doctorId, dateFrom, dateTo);

      expect(result).toEqual([]);
    });

    it('should return cached availability on cache hit', async () => {
      const cachedSlots = [createTestSlot({ id: 'cached-slot' })];
      cache.get.mockResolvedValue(cachedSlots);
      prisma.doctor.count.mockResolvedValue(1);

      const result = await service.getAvailability(doctorId, dateFrom, dateTo);

      expect(result).toEqual(cachedSlots);
      expect(prisma.availabilitySlot.findMany).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when doctor does not exist', async () => {
      prisma.doctor.count.mockResolvedValue(0);

      await expect(service.getAvailability('nonexistent-id', dateFrom, dateTo))
        .rejects.toThrow(NotFoundException);
      await expect(service.getAvailability('nonexistent-id', dateFrom, dateTo))
        .rejects.toThrow('Doctor with id "nonexistent-id" not found');
    });

    it('should cache the availability result', async () => {
      const slots = [createTestSlot({ doctorId })];
      prisma.doctor.count.mockResolvedValue(1);
      cache.get.mockResolvedValue(null);
      prisma.availabilitySlot.findMany.mockResolvedValue(slots);

      await service.getAvailability(doctorId, dateFrom, dateTo);

      expect(cache.set).toHaveBeenCalledWith(
        expect.stringContaining(`doctor:${doctorId}:availability`),
        slots,
        2 * 60 * 1000,
      );
    });

    it('should fallback to DB when cache throws on read', async () => {
      const slots = [createTestSlot({ doctorId })];
      prisma.doctor.count.mockResolvedValue(1);
      cache.get.mockRejectedValue(new Error('Cache error'));
      prisma.availabilitySlot.findMany.mockResolvedValue(slots);

      const result = await service.getAvailability(doctorId, dateFrom, dateTo);

      expect(result).toEqual(slots);
    });

    it('should handle cache write failure gracefully', async () => {
      const slots = [createTestSlot({ doctorId })];
      prisma.doctor.count.mockResolvedValue(1);
      cache.get.mockResolvedValue(null);
      cache.set.mockRejectedValue(new Error('Write error'));
      prisma.availabilitySlot.findMany.mockResolvedValue(slots);

      const result = await service.getAvailability(doctorId, dateFrom, dateTo);

      expect(result).toEqual(slots);
    });
  });
});