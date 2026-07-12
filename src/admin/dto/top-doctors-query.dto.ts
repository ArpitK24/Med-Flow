import { IsOptional, IsInt, Min, Max, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class TopDoctorsQueryDto {
  @ApiPropertyOptional({
    description: 'Number of top doctors to return',
    minimum: 1,
    maximum: 50,
    default: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;

  @ApiPropertyOptional({
    description: 'Time period',
    enum: ['week', 'month', 'year'],
    default: 'month',
  })
  @IsOptional()
  @IsIn(['week', 'month', 'year'])
  period: 'week' | 'month' | 'year' = 'month';
}