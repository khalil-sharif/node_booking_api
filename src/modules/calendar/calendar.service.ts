import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import ical, { ICalCalendarMethod } from 'ical-generator';
import { BookingStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Build an iCal (.ics) document for either a staff member's schedule or a
   * customer's appointments. Times are emitted as UTC instants; calendar apps
   * localize for the subscriber.
   */
  async generateIcs(params: { staffId?: string; customerId?: string }): Promise<string> {
    if (!params.staffId && !params.customerId) {
      throw new BadRequestException('Provide staffId or customerId');
    }

    const bookings = await this.prisma.booking.findMany({
      where: {
        staffId: params.staffId,
        customerId: params.customerId,
        status: { in: [BookingStatus.pending, BookingStatus.confirmed, BookingStatus.in_progress] },
      },
      include: { service: true, staff: true, location: true, customer: true },
      orderBy: { startTime: 'asc' },
    });

    const name = params.staffId
      ? `Staff schedule ${params.staffId}`
      : `Appointments ${params.customerId}`;

    const calendar = ical({
      name,
      prodId: this.config.get<string>('ical.prodId'),
    });
    calendar.method(ICalCalendarMethod.PUBLISH);

    for (const b of bookings) {
      const locationName =
        (b.location.addressJson as any)?.line1 ?? b.location.name ?? undefined;
      calendar.createEvent({
        id: b.id,
        start: b.startTime,
        end: b.endTime,
        summary: b.service.name,
        description: [
          b.staff ? `Staff: ${b.staff.name}` : null,
          `Customer: ${b.customer.name}`,
          b.notes ? `Notes: ${b.notes}` : null,
          `Status: ${b.status}`,
        ]
          .filter(Boolean)
          .join('\n'),
        location: locationName,
      });
    }

    return calendar.toString();
  }
}
