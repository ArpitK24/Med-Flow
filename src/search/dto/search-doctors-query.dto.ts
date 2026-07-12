import { IsString, IsOptional, MinLength, MaxLength, IsNumber, Min, Max, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';

export class SearchDoctorsQueryDto extends PaginationQueryDto {
  @ApiProperty({ description: 'Search query for doctor name, specialization, or bio', example: 'cardiologist' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  q: string;

  @ApiPropertyOptional({ description: 'Filter by specialization', example: 'Cardiology' })
  @IsOptional()
  @IsString()
  specialization?: string;

  @ApiPropertyOptional({ description: 'Minimum rating filter', example: 4.0, minimum: 0, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  minRating?: number;

  @ApiPropertyOptional({ description: 'Maximum consultation fee (in paise)', example: 5000, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxFee?: number;

  @ApiPropertyOptional({ description: 'Filter by available date (ISO 8601)', example: '2025-07-15' })
  @IsOptional()
  @IsDateString()
  availableDate?: string;
}