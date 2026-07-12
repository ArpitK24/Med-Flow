import { IsOptional, IsString, IsNumber, Min, Max, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';

const ALLOWED_SORT_FIELDS = [
  'rating',
  'experienceYears',
  'consultationFee',
  'createdAt',
] as const;

export type DoctorSortField = (typeof ALLOWED_SORT_FIELDS)[number];

export class DoctorListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by specialization',
    example: 'Cardiology',
  })
  @IsOptional()
  @IsString()
  specialization?: string;

  @ApiPropertyOptional({
    description: 'Minimum rating filter (0-5)',
    example: 4.0,
    minimum: 0,
    maximum: 5,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  minRating?: number;

  @ApiPropertyOptional({
    description: 'Filter doctors who have availability on this date (ISO format)',
    example: '2025-01-15',
  })
  @IsOptional()
  @IsString()
  availableDate?: string;

  @ApiPropertyOptional({
    description: 'Sort by field',
    enum: ALLOWED_SORT_FIELDS,
    default: 'createdAt',
  })
  @IsOptional()
  @IsIn(ALLOWED_SORT_FIELDS)
  override sortBy?: DoctorSortField = 'createdAt';
}