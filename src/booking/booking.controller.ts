import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { Consultation } from '@prisma/client';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { CurrentUser, RequireRoles } from '@/common/decorators/roles.decorator';
import { Idempotent } from '@/common/decorators/idempotency.decorator';
import { UserRole } from '@prisma/client';
import type { JwtPayload } from '@/common/interfaces';
import { BookingService, ConsultationDetail, PaginatedResponse } from './booking.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { DoctorBookingQueryDto } from './dto/doctor-booking-query.dto';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';

@ApiTags('Bookings')
@ApiBearerAuth('access-token')
@Controller('bookings')
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @Idempotent()
  @ApiOperation({
    summary: 'Create a booking',
    description:
      'Authenticated patient creates a new consultation booking. Uses idempotency to prevent duplicate bookings.',
  })
  @ApiResponse({ status: 201, description: 'Booking created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Slot not found' })
  @ApiResponse({ status: 409, description: 'Slot already booked / duplicate request' })
  async createBooking(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateBookingDto,
  ): Promise<Consultation> {
    return this.bookingService.createBooking(user.sub, dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'List my bookings',
    description: 'Authenticated patient lists their own bookings.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({ name: 'sortBy', required: false, type: String, example: 'createdAt' })
  @ApiQuery({ name: 'sortOrder', required: false, enum: ['asc', 'desc'] })
  @ApiResponse({ status: 200, description: 'Paginated list of my bookings' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async listMyBookings(
    @CurrentUser() user: JwtPayload,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedResponse<Consultation>> {
    return this.bookingService.listMyBookings(user.sub, query);
  }

  // Static route BEFORE dynamic :id route to prevent 'doctor' being captured as an id
  @Get('doctor/:doctorId')
  @RequireRoles(UserRole.DOCTOR, UserRole.ADMIN)
  @ApiOperation({
    summary: 'List doctor bookings',
    description:
      'Doctor or admin lists bookings for a specific doctor with optional filters.',
  })
  @ApiParam({ name: 'doctorId', description: 'Doctor ULID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW'],
  })
  @ApiQuery({ name: 'dateFrom', required: false, type: String, example: '2025-01-01' })
  @ApiQuery({ name: 'dateTo', required: false, type: String, example: '2025-01-31' })
  @ApiResponse({ status: 200, description: 'Paginated list of doctor bookings' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  async listDoctorBookings(
    @Param('doctorId') doctorId: string,
    @Query() query: DoctorBookingQueryDto,
  ): Promise<PaginatedResponse<Consultation>> {
    return this.bookingService.listDoctorBookings(doctorId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Get booking details',
    description:
      'Authenticated user (patient or doctor) retrieves full booking details.',
  })
  @ApiParam({ name: 'id', description: 'Consultation ULID' })
  @ApiResponse({ status: 200, description: 'Booking details' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your booking' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  async getBookingDetails(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<ConsultationDetail> {
    return this.bookingService.getBookingDetails(user.sub, id);
  }

  @Post(':id/cancel')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Cancel a booking',
    description:
      'Authenticated patient cancels a scheduled booking. Releases the slot and refunds payment.',
  })
  @ApiParam({ name: 'id', description: 'Consultation ULID' })
  @ApiResponse({ status: 200, description: 'Booking cancelled successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your booking' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Cannot cancel — invalid status' })
  async cancelBooking(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CancelBookingDto,
  ): Promise<Consultation> {
    return this.bookingService.cancelBooking(user.sub, id, dto.reason);
  }
}