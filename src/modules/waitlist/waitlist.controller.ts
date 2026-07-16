import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { WaitlistStatus } from '@prisma/client';
import { JoinWaitlistDto, WaitlistService } from './waitlist.service';

@ApiTags('waitlist')
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Post()
  join(@Body() dto: JoinWaitlistDto) {
    return this.waitlist.join(dto);
  }

  @Get()
  list(
    @Query('serviceId') serviceId?: string,
    @Query('staffId') staffId?: string,
    @Query('status') status?: WaitlistStatus,
  ) {
    return this.waitlist.list({ serviceId, staffId, status });
  }

  @Delete(':id')
  leave(@Param('id', ParseUUIDPipe) id: string) {
    return this.waitlist.leave(id);
  }
}
