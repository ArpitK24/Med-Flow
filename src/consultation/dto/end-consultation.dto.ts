import { IsOptional, IsString, IsBoolean, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class EndConsultationDto {
  @ApiPropertyOptional({
    description: 'Doctor diagnosis from the consultation',
    maxLength: 5000,
    example: 'Acute upper respiratory tract infection',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  diagnosis?: string;

  @ApiPropertyOptional({
    description: 'Additional notes from the consultation',
    maxLength: 10000,
    example: 'Patient advised to rest and stay hydrated. Follow up in one week if symptoms persist.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  notes?: string;

  @ApiPropertyOptional({
    description: 'Whether a follow-up consultation is recommended',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  followUpRecommended?: boolean;
}