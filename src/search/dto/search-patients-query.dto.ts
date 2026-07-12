import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { PaginationQueryDto } from '@/common/dto/pagination.dto';

export class SearchPatientsQueryDto extends PaginationQueryDto {
  @ApiProperty({ description: 'Search query for patient name, email, or phone', example: 'john' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  q: string;
}