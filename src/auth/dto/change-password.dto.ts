import { IsString, MinLength, MaxLength, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ChangePasswordDto {
  @ApiProperty({
    description: 'Current password',
    example: 'OldP@ssw0rd',
  })
  @IsString()
  @MinLength(1)
  currentPassword: string;

  @ApiProperty({
    description:
      'New password — must contain at least one lowercase, one uppercase, one digit, and one special character',
    example: 'NewSecureP@ssw0rd',
    minLength: 8,
    maxLength: 128,
  })
  @MinLength(8)
  @MaxLength(128)
  @Matches(
    /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/,
    {
      message:
        'Password must contain at least one lowercase letter, one uppercase letter, one digit, and one special character (@$!%*?&)',
    },
  )
  newPassword: string;
}