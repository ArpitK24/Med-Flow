import { IsString, IsOptional, MinLength, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class MedicationDto {
  @ApiProperty({
    description: 'Name of the medication',
    minLength: 1,
    maxLength: 255,
    example: 'Paracetamol',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  @ApiProperty({
    description: 'Dosage of the medication',
    minLength: 1,
    maxLength: 100,
    example: '500mg',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  dosage: string;

  @ApiProperty({
    description: 'How often the medication should be taken',
    minLength: 1,
    maxLength: 100,
    example: 'Twice daily',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  frequency: string;

  @ApiProperty({
    description: 'Duration of the medication course',
    minLength: 1,
    maxLength: 100,
    example: '7 days',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  duration: string;

  @ApiPropertyOptional({
    description: 'Special instructions for taking the medication',
    maxLength: 500,
    example: 'Take after meals',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  instructions?: string;
}