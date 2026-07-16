import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { BookingsService } from './bookings.service';
import { CalendarService } from '../calendar/calendar.service';
import {
  CancelBookingDto,
  CreateBookingDto,
  CreateRecurringBookingDto,
  ListBookingsDto,
  RescheduleBookingDto,
  WalkInDto,
} from './dto/booking.dto';

@ApiTags('bookings')
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly calendar: CalendarService,
  ) {}

  // NOTE: declared before ':id' so the literal path wins the route match.
  @Get('calendar.ics')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="bookings.ics"')
  async calendarIcs(
    @Res() res: Response,
    @Query('staffId') staffId?: string,
    @Query('customerId') customerId?: string,
  ) {
    const ics = await this.calendar.generateIcs({ staffId, customerId });
    res.send(ics);
  }

  @Post()
  create(@Body() dto: CreateBookingDto) {
    return this.bookings.create(dto);
  }

  @Post('recurring')
  createRecurring(@Body() dto: CreateRecurringBookingDto) {
    return this.bookings.createRecurring(dto);
  }

  @Post('walk-in')
  walkIn(@Body() dto: WalkInDto) {
    return this.bookings.walkIn(dto);
  }

  @Get()
  list(@Query() query: ListBookingsDto) {
    return this.bookings.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.findOne(id);
  }

  @Put(':id/confirm')
  confirm(@Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.confirm(id);
  }

  @Put(':id/reschedule')
  reschedule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleBookingDto) {
    return this.bookings.reschedule(id, dto);
  }

  @Put(':id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBookingDto) {
    return this.bookings.cancel(id, dto);
  }

  @Put(':id/no-show')
  noShow(@Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.markNoShow(id);
  }

  @Put(':id/complete')
  complete(@Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.complete(id);
  }

  @Put('recurring/:groupId/cancel')
  cancelRecurring(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookings.cancelRecurringGroup(groupId, dto);
  }
}
