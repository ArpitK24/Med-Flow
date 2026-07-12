import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateBookingDto {
  @ApiProperty({
    description: 'Availability slot ULID to book',
    example: '01JHZWSE5XN3K7QABCDEF1234',
  })
  @IsString()
  @IsNotEmpty()
  slotId: string;

  @ApiProperty({
    description:
      'Idempotency key for safe retry of booking creation (required)',
    example: 'idem_550e8400-e29b-41d4-a716-446655440000',
  })
  @IsString()
  @IsNotEmpty()
  idempotencyKey: string;

  @ApiPropertyOptional({
    description: 'Patient notes for the consultation',
    example: 'Recurring headache for the past 3 days.',
  })
  @IsOptional()
  @IsString()
  notes?: string;
}