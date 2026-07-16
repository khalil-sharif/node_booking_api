import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { StaffService } from './staff.service';
import {
  AddOverridesDto,
  CreateStaffDto,
  SetAvailabilityDto,
  UpdateStaffDto,
} from './dto/staff.dto';

@ApiTags('staff')
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  findAll(
    @Query('serviceId') serviceId?: string,
    @Query('locationId') locationId?: string,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.staff.findAll({
      serviceId,
      locationId,
      includeInactive: includeInactive === 'true',
    });
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.staff.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateStaffDto) {
    return this.staff.create(dto);
  }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStaffDto) {
    return this.staff.update(id, dto);
  }

  @Put(':id/availability')
  setAvailability(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetAvailabilityDto) {
    return this.staff.setAvailability(id, dto);
  }

  @Put(':id/overrides')
  addOverrides(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddOverridesDto) {
    return this.staff.addOverrides(id, dto);
  }
}
