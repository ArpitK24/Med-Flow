import {
  IsString,
  IsOptional,
  IsEnum,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuditAction, DataClassification } from '@prisma/client';

export class CreateAuditLogDto {
  @ApiPropertyOptional({ description: 'User ID performing the action' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({ description: 'Audit action type', enum: AuditAction })
  @IsEnum(AuditAction)
  action: AuditAction;

  @ApiProperty({ description: 'Resource type (e.g. consultation, prescription)', example: 'consultation' })
  @IsString()
  @MaxLength(100)
  resourceType: string;

  @ApiProperty({ description: 'Resource ID', example: '01HXYZ...' })
  @IsString()
  @MaxLength(255)
  resourceId: string;

  @ApiPropertyOptional({ description: 'Client IP address' })
  @IsOptional()
  @IsString()
  ipAddress?: string;

  @ApiPropertyOptional({ description: 'Client user agent' })
  @IsOptional()
  @IsString()
  userAgent?: string;

  @ApiPropertyOptional({ description: 'Request payload (JSON-serializable)' })
  @IsOptional()
  requestPayload?: unknown;

  @ApiPropertyOptional({ description: 'Response payload (JSON-serializable)' })
  @IsOptional()
  responsePayload?: unknown;

  @ApiPropertyOptional({
    description: 'Data classification level',
    enum: DataClassification,
    default: DataClassification.INTERNAL,
  })
  @IsOptional()
  @IsEnum(DataClassification)
  classification: DataClassification = DataClassification.INTERNAL;
}