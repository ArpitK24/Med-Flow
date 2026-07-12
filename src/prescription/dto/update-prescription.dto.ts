import { IsArray, ArrayMinSize, ValidateNested, IsOptional, IsString, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { MedicationDto } from './medication.dto';

export class UpdatePrescriptionDto {
  @ApiPropertyOptional({
    description: 'Updated list of prescribed medications',
    type: [MedicationDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => MedicationDto)
  medications?: MedicationDto[];

  @ApiPropertyOptional({
    description: 'Updated notes about the prescription',
    maxLength: 5000,
    example: 'Continue medication for full duration. Review after 2 weeks.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}