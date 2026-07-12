import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
} from '@nestjs/swagger';
import { SearchService, PaginatedResponse, SearchResult } from './search.service';
import { SearchDoctorsQueryDto } from './dto/search-doctors-query.dto';
import { SearchPatientsQueryDto } from './dto/search-patients-query.dto';
import { RequireRoles } from '@/common/decorators/roles.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get('doctors')
  @ApiOperation({
    summary: 'Search doctors',
    description:
      'Public endpoint to search doctors by name, specialization, or bio with optional filters for rating, fee, availability.',
  })
  @ApiQuery({ name: 'q', required: true, type: String, description: 'Search query', example: 'cardiologist' })
  @ApiQuery({ name: 'specialization', required: false, type: String, example: 'Cardiology' })
  @ApiQuery({ name: 'minRating', required: false, type: Number, example: 4.0 })
  @ApiQuery({ name: 'maxFee', required: false, type: Number, example: 5000 })
  @ApiQuery({ name: 'availableDate', required: false, type: String, example: '2025-07-15' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiResponse({ status: 200, description: 'Paginated search results for doctors' })
  @ApiResponse({ status: 400, description: 'Invalid query parameters' })
  async searchDoctors(
    @Query() query: SearchDoctorsQueryDto,
  ): Promise<PaginatedResponse<SearchResult>> {
    return this.searchService.searchDoctors(query);
  }

  @Get('patients')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Search patients',
    description: 'Admin-only endpoint to search patients by name, email, or phone.',
  })
  @ApiQuery({ name: 'q', required: true, type: String, description: 'Search query', example: 'john' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiResponse({ status: 200, description: 'Paginated search results for patients' })
  @ApiResponse({ status: 400, description: 'Invalid query parameters' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  async searchPatients(
    @Query() query: SearchPatientsQueryDto,
  ): Promise<PaginatedResponse<SearchResult>> {
    return this.searchService.searchPatients(query);
  }
}