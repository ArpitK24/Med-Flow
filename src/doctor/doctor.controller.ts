import {
  Controller,
  Get,
  Patch,
  Param,
  Query,
  Body,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { DoctorService, DoctorWithProfile, DoctorListItem, PaginatedResponse } from './doctor.service';
import { DoctorListQueryDto } from './dto/doctor-list-query.dto';
import { UpdateDoctorProfileDto } from './dto/update-doctor-profile.dto';
import { RequireRoles, CurrentUser } from '@/common/decorators/roles.decorator';
import { UserRole } from '@prisma/client';
import { Doctor, AvailabilitySlot } from '@prisma/client';
import type { JwtPayload } from '@/common/interfaces';

@ApiTags('Doctors')
@Controller('doctors')
export class DoctorController {
  constructor(private readonly doctorService: DoctorService) {}

  @Get()
  @ApiOperation({
    summary: 'List doctors',
    description: 'Public endpoint to list doctors with filters and pagination.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({
    name: 'specialization',
    required: false,
    type: String,
    example: 'Cardiology',
  })
  @ApiQuery({ name: 'minRating', required: false, type: Number, example: 4.0 })
  @ApiQuery({
    name: 'availableDate',
    required: false,
    type: String,
    example: '2025-01-15',
  })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: ['rating', 'experienceYears', 'consultationFee', 'createdAt'],
  })
  @ApiQuery({ name: 'sortOrder', required: false, enum: ['asc', 'desc'] })
  @ApiResponse({ status: 200, description: 'Paginated list of doctors' })
  async findAll(
    @Query() query: DoctorListQueryDto,
  ): Promise<PaginatedResponse<DoctorListItem>> {
    return this.doctorService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get doctor details',
    description: 'Public endpoint to get doctor details with user profile.',
  })
  @ApiParam({ name: 'id', description: 'Doctor ULID' })
  @ApiResponse({ status: 200, description: 'Doctor details' })
  @ApiResponse({ status: 404, description: 'Doctor not found' })
  async findById(@Param('id') id: string): Promise<DoctorWithProfile> {
    return this.doctorService.findById(id);
  }

  @Get(':id/availability')
  @ApiOperation({
    summary: 'Get doctor availability',
    description:
      'Public endpoint to get available (not booked, not blocked) slots for a doctor within a date range.',
  })
  @ApiParam({ name: 'id', description: 'Doctor ULID' })
  @ApiQuery({
    name: 'dateFrom',
    required: true,
    type: String,
    description: 'Start date (ISO 8601)',
  })
  @ApiQuery({
    name: 'dateTo',
    required: true,
    type: String,
    description: 'End date (ISO 8601)',
  })
  @ApiResponse({ status: 200, description: 'List of available slots' })
  @ApiResponse({ status: 404, description: 'Doctor not found' })
  @ApiResponse({ status: 400, description: 'Invalid date format' })
  async getAvailability(
    @Param('id') id: string,
    @Query('dateFrom') dateFrom: string,
    @Query('dateTo') dateTo: string,
  ): Promise<AvailabilitySlot[]> {
    const from = new Date(dateFrom);
    const to = new Date(dateTo);

    if (isNaN(from.getTime()) || isNaN(to.getTime())) {
      throw new BadRequestException(
        'Invalid date format. Use ISO 8601 format (e.g. 2025-01-15).',
      );
    }

    return this.doctorService.getAvailability(id, from, to);
  }

  @Patch('me/profile')
  @RequireRoles(UserRole.DOCTOR)
  @ApiOperation({
    summary: 'Update own doctor profile',
    description: 'Authenticated doctor updates their own profile information.',
  })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Profile updated successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Doctor profile not found' })
  async updateDoctorProfile(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateDoctorProfileDto,
  ): Promise<Doctor> {
    const doctorRecord = await this.doctorService.findByUserId(user.sub);

    if (!doctorRecord) {
      throw new NotFoundException(
        'Doctor profile not found for the authenticated user',
      );
    }

    return this.doctorService.updateDoctorProfile(doctorRecord.id, dto);
  }
}