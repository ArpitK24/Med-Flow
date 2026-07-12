import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { AdminService } from './admin.service';
import { RevenueQueryDto } from './dto/revenue-query.dto';
import { DateRangeQueryDto } from './dto/date-range-query.dto';
import { TopDoctorsQueryDto } from './dto/top-doctors-query.dto';
import { RequireRoles } from '@/common/decorators/roles.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('dashboard')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get dashboard statistics',
    description: 'Returns aggregated stats: total users, doctors, consultations, revenue, and status breakdown.',
  })
  @ApiResponse({ status: 200, description: 'Dashboard stats' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  async getDashboard(): Promise<ReturnType<AdminService['getDashboardStats']>> {
    return this.adminService.getDashboardStats();
  }

  @Get('revenue')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get revenue report',
    description: 'Revenue aggregation by day, week, or month within a date range.',
  })
  @ApiResponse({ status: 200, description: 'Revenue report' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  getRevenue(
    @Query() query: RevenueQueryDto,
  ): ReturnType<AdminService['getRevenueReport']> {
    return this.adminService.getRevenueReport(query);
  }

  @Get('consultations/stats')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get consultation statistics',
    description: 'Consultation metrics including completion rate, no-show rate, cancellation rate, and daily breakdown.',
  })
  @ApiResponse({ status: 200, description: 'Consultation statistics' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  getConsultationStats(
    @Query() query: DateRangeQueryDto,
  ): ReturnType<AdminService['getConsultationStats']> {
    return this.adminService.getConsultationStats(query);
  }

  @Get('doctors/top')
  @RequireRoles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get top doctors',
    description: 'Top doctors ranked by revenue, consultation count, and rating within a time period.',
  })
  @ApiResponse({ status: 200, description: 'Top doctors list' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — insufficient role' })
  getTopDoctors(
    @Query() query: TopDoctorsQueryDto,
  ): ReturnType<AdminService['getTopDoctors']> {
    return this.adminService.getTopDoctors(query);
  }

  @Get('system-health')
  @RequireRoles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get system health',
    description: 'System health overview including database, Redis, and BullMQ queue statuses.',
  })
  @ApiResponse({ status: 200, description: 'System health status' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — SUPER_ADMIN only' })
  getSystemHealth(): ReturnType<AdminService['getSystemHealth']> {
    return this.adminService.getSystemHealth();
  }
}