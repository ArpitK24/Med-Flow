import { Test, TestingModule } from '@nestjs/testing';
import {
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { UserService, UserProfileDto, PaginatedResponse } from '@/user/user.service';
import { PrismaService } from '@/prisma/prisma.service';
import { UpdateProfileDto } from '@/user/dto/update-profile.dto';
import { ListUsersQueryDto } from '@/user/dto/list-users-query.dto';
import { createMockPrismaService, createTestUser, createTestProfile } from '../../helpers/test-utils';

// ─── Test Suite ──────────────────────────────────────────────────────────────────

describe('UserService', () => {
  let service: UserService;
  let prisma: Record<string, jest.Mock>;

  const userId = '01HXYZUSER000000000000001';
  const mockUser = createTestUser({ id: userId });
  const mockProfile = createTestProfile({ userId });

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma = createMockPrismaService();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
  });

  // ─── findById Tests ─────────────────────────────────────────────────────────

  describe('findById', () => {
    it('should return user with profile when found', async () => {
      const userWithProfile = { ...mockUser, profile: mockProfile };
      prisma.user.findUnique.mockResolvedValue(userWithProfile);

      const result = await service.findById(userId);

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: userId },
        include: { profile: true },
      });
      expect(result.id).toBe(userId);
      expect(result.email).toBe(mockUser.email);
      expect(result.profile).toBeDefined();
      expect(result.profile?.firstName).toBe('John');
      // passwordHash should be excluded
      expect((result as Record<string, unknown>).passwordHash).toBeUndefined();
    });

    it('should return user without profile when profile is null', async () => {
      const userWithoutProfile = { ...mockUser, profile: null };
      prisma.user.findUnique.mockResolvedValue(userWithoutProfile);

      const result = await service.findById(userId);

      expect(result.profile).toBeNull();
    });

    it('should throw NotFoundException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.findById('nonexistent-id'))
        .rejects.toThrow(NotFoundException);
      await expect(service.findById('nonexistent-id'))
        .rejects.toThrow('User with id "nonexistent-id" not found');
    });

    it('should exclude passwordHash from response', async () => {
      const userWithProfile = { ...mockUser, profile: mockProfile };
      prisma.user.findUnique.mockResolvedValue(userWithProfile);

      const result = await service.findById(userId);

      expect(Object.keys(result)).not.toContain('passwordHash');
    });
  });

  // ─── updateProfile Tests ───────────────────────────────────────────────────

  describe('updateProfile', () => {
    const updateDto: UpdateProfileDto = {
      firstName: 'Jane',
      lastName: 'Smith',
      phone: '+911234567890',
      gender: 'FEMALE',
    };

    it('should update existing profile', async () => {
      const updatedProfile = { ...mockProfile, ...updateDto };
      prisma.profile.findUnique.mockResolvedValue(mockProfile);
      prisma.profile.update.mockResolvedValue(updatedProfile);

      const result = await service.updateProfile(userId, updateDto);

      expect(prisma.profile.update).toHaveBeenCalledWith({
        where: { userId },
        data: {
          firstName: 'Jane',
          lastName: 'Smith',
          phone: '+911234567890',
          gender: 'FEMALE',
        },
      });
      expect(result.firstName).toBe('Jane');
    });

    it('should create profile when none exists', async () => {
      const newProfile = { ...mockProfile, ...updateDto };
      prisma.profile.findUnique.mockResolvedValue(null);
      prisma.profile.create.mockResolvedValue(newProfile);

      const result = await service.updateProfile(userId, updateDto);

      expect(prisma.profile.create).toHaveBeenCalledWith({
        data: {
          userId,
          firstName: 'Jane',
          lastName: 'Smith',
          phone: '+911234567890',
          gender: 'FEMALE',
        },
      });
      expect(result.firstName).toBe('Jane');
    });

    it('should handle address field', async () => {
      const addressDto: UpdateProfileDto = {
        firstName: 'Jane',
        lastName: 'Smith',
        address: { street: '123 Main St', city: 'Mumbai', state: 'MH' },
      };
      prisma.profile.findUnique.mockResolvedValue(mockProfile);
      prisma.profile.update.mockResolvedValue({ ...mockProfile, ...addressDto });

      const result = await service.updateProfile(userId, addressDto);

      const updateCall = prisma.profile.update.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(updateCall.data.address).toEqual({ street: '123 Main St', city: 'Mumbai', state: 'MH' });
    });

    it('should handle avatarUrl field', async () => {
      const avatarDto: UpdateProfileDto = {
        firstName: 'Jane',
        lastName: 'Smith',
        avatarUrl: 'https://cdn.example.com/new-avatar.jpg',
      };
      prisma.profile.findUnique.mockResolvedValue(mockProfile);
      prisma.profile.update.mockResolvedValue({ ...mockProfile, ...avatarDto });

      await service.updateProfile(userId, avatarDto);

      const updateCall = prisma.profile.update.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(updateCall.data.avatarUrl).toBe('https://cdn.example.com/new-avatar.jpg');
    });

    it('should handle dateOfBirth field conversion', async () => {
      const dobDto: UpdateProfileDto = {
        firstName: 'Jane',
        lastName: 'Smith',
        dateOfBirth: '1995-06-15',
      };
      prisma.profile.findUnique.mockResolvedValue(mockProfile);
      prisma.profile.update.mockResolvedValue({ ...mockProfile, ...dobDto });

      await service.updateProfile(userId, dobDto);

      const updateCall = prisma.profile.update.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(updateCall.data.dateOfBirth).toEqual(new Date('1995-06-15'));
    });

    it('should create profile with optional fields when none exists', async () => {
      const minimalDto: UpdateProfileDto = { firstName: 'New', lastName: 'User' };
      prisma.profile.findUnique.mockResolvedValue(null);
      prisma.profile.create.mockResolvedValue({ ...mockProfile, firstName: 'New', lastName: 'User' });

      await service.updateProfile(userId, minimalDto);

      expect(prisma.profile.create).toHaveBeenCalledWith({
        data: { userId, firstName: 'New', lastName: 'User' },
      });
    });
  });

  // ─── listUsers Tests ───────────────────────────────────────────────────────

  describe('listUsers', () => {
    function createDefaultQuery(): ListUsersQueryDto {
      return { page: 1, limit: 20, sortBy: 'createdAt', sortOrder: 'desc' };
    }

    it('should return paginated user list with profiles', async () => {
      const query = createDefaultQuery();
      const users = [
        { ...mockUser, profile: mockProfile },
      ];

      prisma.user.findMany.mockResolvedValue(users);
      prisma.user.count.mockResolvedValue(1);

      const result = await service.listUsers(query);

      expect(result.data).toHaveLength(1);
      expect(result.data[0].email).toBe(mockUser.email);
      expect(result.data[0].profile?.firstName).toBe('John');
      expect(result.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
          skip: 0,
          take: 20,
        }),
      );
    });

    it('should filter by role', async () => {
      const query: ListUsersQueryDto = { ...createDefaultQuery(), role: 'DOCTOR' };
      prisma.user.findMany.mockResolvedValue([]);
      prisma.user.count.mockResolvedValue(0);

      await service.listUsers(query);

      const findManyCall = prisma.user.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(findManyCall.where.role).toBe('DOCTOR');
    });

    it('should filter by isActive', async () => {
      const query: ListUsersQueryDto = { ...createDefaultQuery(), isActive: false };
      prisma.user.findMany.mockResolvedValue([]);
      prisma.user.count.mockResolvedValue(0);

      await service.listUsers(query);

      const findManyCall = prisma.user.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(findManyCall.where.isActive).toBe(false);
    });

    it('should filter by search term (email)', async () => {
      const query: ListUsersQueryDto = { ...createDefaultQuery(), search: 'john' };
      prisma.user.findMany.mockResolvedValue([]);
      prisma.user.count.mockResolvedValue(0);

      await service.listUsers(query);

      const findManyCall = prisma.user.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(findManyCall.where.OR).toBeDefined();
      expect(findManyCall.where.OR).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ email: expect.objectContaining({ contains: 'john' }) }),
        ]),
      );
    });

    it('should handle pagination correctly', async () => {
      const query: ListUsersQueryDto = { ...createDefaultQuery(), page: 3, limit: 10 };
      prisma.user.findMany.mockResolvedValue([]);
      prisma.user.count.mockResolvedValue(25);

      const result = await service.listUsers(query);

      const findManyCall = prisma.user.findMany.mock.calls[0][0] as { skip: number; take: number };
      expect(findManyCall.skip).toBe(20);
      expect(findManyCall.take).toBe(10);
      expect(result.meta).toEqual({ page: 3, limit: 10, total: 25, totalPages: 3 });
    });

    it('should exclude passwordHash from list results', async () => {
      const query = createDefaultQuery();
      const users = [{ ...mockUser, profile: mockProfile }];
      prisma.user.findMany.mockResolvedValue(users);
      prisma.user.count.mockResolvedValue(1);

      const result = await service.listUsers(query);

      expect(result.data[0]).not.toHaveProperty('passwordHash');
    });

    it('should return null profile for users without profile', async () => {
      const query = createDefaultQuery();
      const users = [{ ...mockUser, profile: null }];
      prisma.user.findMany.mockResolvedValue(users);
      prisma.user.count.mockResolvedValue(1);

      const result = await service.listUsers(query);

      expect(result.data[0].profile).toBeNull();
    });

    it('should default to createdAt desc sorting for invalid sort fields', async () => {
      const query: ListUsersQueryDto = { ...createDefaultQuery(), sortBy: 'invalidField' };
      prisma.user.findMany.mockResolvedValue([]);
      prisma.user.count.mockResolvedValue(0);

      await service.listUsers(query);

      const findManyCall = prisma.user.findMany.mock.calls[0][0] as { orderBy: Record<string, string> };
      expect(findManyCall.orderBy.createdAt).toBe('desc');
    });
  });

  // ─── deactivateUser Tests ──────────────────────────────────────────────────

  describe('deactivateUser', () => {
    const adminId = '01HXYZADMIN000000000001';

    it('should deactivate an active user', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, isActive: true });
      prisma.user.update.mockResolvedValue({ ...mockUser, isActive: false });

      await service.deactivateUser(adminId, userId);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { isActive: false },
      });
    });

    it('should throw NotFoundException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.deactivateUser(adminId, 'nonexistent-id'))
        .rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException when user is already deactivated', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, isActive: false });

      await expect(service.deactivateUser(adminId, userId))
        .rejects.toThrow(ConflictException);
      await expect(service.deactivateUser(adminId, userId))
        .rejects.toThrow('already deactivated');
    });
  });

  // ─── activateUser Tests ────────────────────────────────────────────────────

  describe('activateUser', () => {
    const adminId = '01HXYZADMIN000000000001';

    it('should activate a deactivated user', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, isActive: false });
      prisma.user.update.mockResolvedValue({ ...mockUser, isActive: true });

      await service.activateUser(adminId, userId);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { isActive: true },
      });
    });

    it('should throw NotFoundException when user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.activateUser(adminId, 'nonexistent-id'))
        .rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException when user is already active', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, isActive: true });

      await expect(service.activateUser(adminId, userId))
        .rejects.toThrow(ConflictException);
      await expect(service.activateUser(adminId, userId))
        .rejects.toThrow('already active');
    });
  });
});