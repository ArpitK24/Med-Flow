import { IsString, IsNotEmpty, IsArray, ArrayMinSize, ValidateNested, IsOptional, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MedicationDto } from './medication.dto';

export class CreatePrescriptionDto {
  @ApiProperty({
    description: 'ID of the completed consultation this prescription is for',
    example: '01HXYZ...',
  })
  @IsString()
  @IsNotEmpty()
  consultationId: string;

  @ApiProperty({
    description: 'List of prescribed medications',
    type: [MedicationDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => MedicationDto)
  medications: MedicationDto[];

  @ApiPropertyOptional({
    description: 'Additional notes about the prescription',
    maxLength: 5000,
    example: 'Complete the full course of antibiotics. Avoid dairy products while on medication.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}