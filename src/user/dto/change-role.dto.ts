import { IsEnum } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

export class ChangeRoleDto {
  @ApiProperty({
    description: 'The new role to assign to the user',
    enum: UserRole,
    example: UserRole.DOCTOR,
  })
  @IsEnum(UserRole, { message: 'role must be a valid UserRole enum value' })
  role: UserRole;
}