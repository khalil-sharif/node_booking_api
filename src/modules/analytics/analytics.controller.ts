import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';

@ApiTags('analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('bookings')
  bookings(
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('locationId') locationId?: string,
    @Query('staffId') staffId?: string,
  ) {
    return this.analytics.bookings({ dateFrom, dateTo, locationId, staffId });
  }

  @Get('revenue')
  revenue(
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('locationId') locationId?: string,
    @Query('staffId') staffId?: string,
  ) {
    return this.analytics.revenue({ dateFrom, dateTo, locationId, staffId });
  }

  @Get('utilization')
  utilization(
    @Query('dateFrom') dateFrom: string,
    @Query('dateTo') dateTo: string,
    @Query('locationId') locationId?: string,
    @Query('staffId') staffId?: string,
  ) {
    return this.analytics.utilization({ dateFrom, dateTo, locationId, staffId });
  }

  @Get('customers')
  customers(@Query('limit') limit?: string) {
    return this.analytics.topCustomers(limit ? parseInt(limit, 10) : 10);
  }
}
