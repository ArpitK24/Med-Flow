import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { CurrentUser, RequireRoles } from '@/common/decorators/roles.decorator';
import { Idempotent } from '@/common/decorators/idempotency.decorator';
import { UserRole, Prescription } from '@prisma/client';
import type { JwtPayload } from '@/common/interfaces';
import { PrescriptionService, PrescriptionWithConsultation, PaginatedPrescriptionResponse } from './prescription.service';
import { CreatePrescriptionDto } from './dto/create-prescription.dto';
import { UpdatePrescriptionDto } from './dto/update-prescription.dto';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';

@ApiTags('Prescriptions')
@ApiBearerAuth('access-token')
@Controller('prescriptions')
export class PrescriptionController {
  constructor(private readonly prescriptionService: PrescriptionService) {}

  @Post()
  @RequireRoles(UserRole.DOCTOR)
  @Idempotent()
  @ApiOperation({
    summary: 'Create a prescription',
    description:
      'Doctor creates a prescription for a completed consultation. Only one prescription per consultation is allowed. Uses idempotency to prevent duplicates.',
  })
  @ApiResponse({ status: 201, description: 'Prescription created' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your consultation' })
  @ApiResponse({ status: 404, description: 'Consultation not found' })
  @ApiResponse({ status: 409, description: 'Consultation not completed / prescription already exists' })
  async createPrescription(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreatePrescriptionDto,
  ): Promise<Prescription> {
    return this.prescriptionService.createPrescription(user.sub, dto.consultationId, dto);
  }

  @Get('doctor/me')
  @RequireRoles(UserRole.DOCTOR)
  @ApiOperation({
    summary: 'List doctor\'s prescriptions',
    description: 'Authenticated doctor retrieves a paginated list of all prescriptions they have written.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({ name: 'sortBy', required: false, type: String, example: 'createdAt' })
  @ApiQuery({ name: 'sortOrder', required: false, enum: ['asc', 'desc'] })
  @ApiResponse({ status: 200, description: 'Paginated list of prescriptions' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not a doctor' })
  async getMyPrescriptions(
    @CurrentUser() user: JwtPayload,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedPrescriptionResponse> {
    return this.prescriptionService.getPrescriptionsByDoctor(user.sub, query);
  }

  @Get('patient/:patientId')
  @RequireRoles(UserRole.DOCTOR, UserRole.ADMIN, UserRole.PATIENT)
  @ApiOperation({
    summary: 'List patient prescriptions',
    description:
      'Doctor, admin, or patient retrieves a paginated list of prescriptions for a specific patient. Patients can only view their own prescriptions.',
  })
  @ApiParam({ name: 'patientId', description: 'Patient User ULID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({ name: 'sortBy', required: false, type: String, example: 'createdAt' })
  @ApiQuery({ name: 'sortOrder', required: false, enum: ['asc', 'desc'] })
  @ApiResponse({ status: 200, description: 'Paginated list of prescriptions' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role or accessing another patient\'s data' })
  async getPatientPrescriptions(
    @CurrentUser() user: JwtPayload,
    @Param('patientId') patientId: string,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedPrescriptionResponse> {
    if (user.role === UserRole.PATIENT && user.sub !== patientId) {
      throw new ForbiddenException(
        'Patients can only view their own prescriptions',
      );
    }
    return this.prescriptionService.getPrescriptionsByPatient(patientId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Get prescription details',
    description: 'Authenticated patient or doctor retrieves full prescription details with consultation summary.',
  })
  @ApiParam({ name: 'id', description: 'Prescription ULID' })
  @ApiResponse({ status: 200, description: 'Prescription details' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your prescription' })
  @ApiResponse({ status: 404, description: 'Prescription not found' })
  async getPrescription(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<PrescriptionWithConsultation> {
    return this.prescriptionService.getPrescription(user.sub, id);
  }

  @Patch(':id')
  @RequireRoles(UserRole.DOCTOR)
  @ApiOperation({
    summary: 'Update a prescription',
    description:
      'Doctor updates their own prescription. Only allowed within 24 hours of creation.',
  })
  @ApiParam({ name: 'id', description: 'Prescription ULID' })
  @ApiResponse({ status: 200, description: 'Prescription updated' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your prescription or 24h window expired' })
  @ApiResponse({ status: 404, description: 'Prescription not found' })
  async updatePrescription(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdatePrescriptionDto,
  ): Promise<Prescription> {
    return this.prescriptionService.updatePrescription(user.sub, id, dto);
  }
}