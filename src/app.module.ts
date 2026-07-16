import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from './config/configuration';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { QueueModule } from './common/queue/queue.module';
import { NotificationModule } from './common/notifications/notification.module';
import { HealthController } from './health.controller';
import { ServicesModule } from './modules/services/services.module';
import { StaffModule } from './modules/staff/staff.module';
import { LocationsModule } from './modules/locations/locations.module';
import { CustomersModule } from './modules/customers/customers.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { WaitlistModule } from './modules/waitlist/waitlist.module';
import { RemindersModule } from './modules/reminders/reminders.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    // Global infrastructure
    PrismaModule,
    RedisModule,
    QueueModule,
    NotificationModule,
    // Domain
    ServicesModule,
    StaffModule,
    LocationsModule,
    CustomersModule,
    AvailabilityModule,
    BookingsModule,
    WaitlistModule,
    RemindersModule,
    CalendarModule,
    AnalyticsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
