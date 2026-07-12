import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { CurrentUser, RequireRoles } from '@/common/decorators/roles.decorator';
import { UserRole, Consultation } from '@prisma/client';
import type { JwtPayload } from '@/common/interfaces';
import { ConsultationService, ConsultationWithDetails } from './consultation.service';
import { EndConsultationDto } from './dto/end-consultation.dto';

@ApiTags('Consultations')
@ApiBearerAuth('access-token')
@Controller('consultations')
export class ConsultationController {
  constructor(private readonly consultationService: ConsultationService) {}

  @Get('active')
  @RequireRoles(UserRole.DOCTOR)
  @ApiOperation({
    summary: 'Get active consultation',
    description:
      'Returns the doctor\'s current IN_PROGRESS consultation, if any. A doctor can only have one active consultation at a time.',
  })
  @ApiResponse({ status: 200, description: 'Active consultation or null' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not a doctor' })
  @ApiResponse({ status: 404, description: 'Doctor profile not found' })
  async getActiveConsultation(
    @CurrentUser() user: JwtPayload,
  ): Promise<Consultation | null> {
    return this.consultationService.getActiveConsultation(user.sub);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Get consultation details',
    description:
      'Authenticated patient or doctor retrieves full consultation details including doctor profile, patient profile, prescription, and payment.',
  })
  @ApiParam({ name: 'id', description: 'Consultation ULID' })
  @ApiResponse({ status: 200, description: 'Consultation details' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your consultation' })
  @ApiResponse({ status: 404, description: 'Consultation not found' })
  async getConsultation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<ConsultationWithDetails> {
    return this.consultationService.getConsultation(user.sub, id);
  }

  @Post(':id/start')
  @RequireRoles(UserRole.DOCTOR)
  @ApiOperation({
    summary: 'Start a consultation',
    description:
      'Doctor starts a scheduled consultation. Changes status to IN_PROGRESS and records the start time. Only SCHEDULED consultations can be started.',
  })
  @ApiParam({ name: 'id', description: 'Consultation ULID' })
  @ApiResponse({ status: 200, description: 'Consultation started' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your consultation' })
  @ApiResponse({ status: 404, description: 'Consultation not found' })
  @ApiResponse({ status: 409, description: 'Cannot start — invalid status' })
  async startConsultation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<Consultation> {
    return this.consultationService.startConsultation(user.sub, id);
  }

  @Post(':id/end')
  @RequireRoles(UserRole.DOCTOR)
  @ApiOperation({
    summary: 'End a consultation',
    description:
      'Doctor ends an in-progress consultation. Changes status to COMPLETED, records end time, diagnosis, notes, and follow-up recommendation.',
  })
  @ApiParam({ name: 'id', description: 'Consultation ULID' })
  @ApiResponse({ status: 200, description: 'Consultation ended' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your consultation' })
  @ApiResponse({ status: 404, description: 'Consultation not found' })
  @ApiResponse({ status: 409, description: 'Cannot end — invalid status' })
  async endConsultation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: EndConsultationDto,
  ): Promise<Consultation> {
    return this.consultationService.endConsultation(user.sub, id, dto);
  }

  @Post(':id/no-show')
  @RequireRoles(UserRole.DOCTOR, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Mark consultation as no-show',
    description:
      'Doctor or admin marks a scheduled consultation as no-show. The scheduled time should have already passed.',
  })
  @ApiParam({ name: 'id', description: 'Consultation ULID' })
  @ApiResponse({ status: 200, description: 'Consultation marked as no-show' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  @ApiResponse({ status: 404, description: 'Consultation not found' })
  @ApiResponse({ status: 409, description: 'Cannot mark no-show — invalid status' })
  async markNoShow(
    @Param('id') id: string,
  ): Promise<Consultation> {
    return this.consultationService.markNoShow(id);
  }
}