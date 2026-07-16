import { Module } from '@nestjs/common';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';
import { CustomersModule } from '../customers/customers.module';
import { AvailabilityModule } from '../availability/availability.module';
import { RemindersModule } from '../reminders/reminders.module';
import { WaitlistModule } from '../waitlist/waitlist.module';
import { CalendarModule } from '../calendar/calendar.module';

@Module({
  imports: [CustomersModule, AvailabilityModule, RemindersModule, WaitlistModule, CalendarModule],
  controllers: [BookingsController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
