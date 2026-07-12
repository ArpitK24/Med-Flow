import { IsOptional, IsDateString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnumField } from '@/common/dto/custom-decorators';
import { ConsultationStatus } from '@prisma/client';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';

export class DoctorBookingQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by consultation status',
    enum: ConsultationStatus,
  })
  @IsOptional()
  @IsEnumField(ConsultationStatus)
  status?: ConsultationStatus;

  @ApiPropertyOptional({
    description: 'Filter from date (ISO 8601)',
    example: '2025-01-01',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description: 'Filter to date (ISO 8601)',
    example: '2025-01-31',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}