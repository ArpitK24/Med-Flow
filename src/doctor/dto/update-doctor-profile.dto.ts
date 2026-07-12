import { IsOptional, IsString, IsNotEmpty, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsPositiveInt } from '@/common/dto/custom-decorators';

export class UpdateDoctorProfileDto {
  @ApiProperty({
    description: 'Doctor specialization',
    example: 'Cardiology',
  })
  @IsString()
  @IsNotEmpty()
  specialization: string;

  @ApiPropertyOptional({
    description: 'Doctor bio / about section',
    example: 'Experienced cardiologist with 15 years of practice.',
  })
  @IsOptional()
  @IsString()
  bio?: string;

  @ApiProperty({
    description: 'Consultation fee in paise (smallest currency unit)',
    example: 50000,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  consultationFee: number;

  @ApiProperty({
    description: 'Years of professional experience',
    example: 15,
  })
  @Type(() => Number)
  @IsPositiveInt()
  experienceYears: number;
}