import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import {
  dayOfWeekInZone,
  eachDateIso,
  formatInZone,
  isoDateInZone,
  zonedWallClockToUtc,
} from '../../common/time/time.util';
import {
  ExistingBooking,
  SlotGeneratorService,
  TimeWindow,
} from './slot-generator.service';

/** Booking statuses that occupy a slot (block new bookings). */
export const ACTIVE_STATUSES: BookingStatus[] = [
  BookingStatus.pending,
  BookingStatus.confirmed,
  BookingStatus.in_progress,
];

export interface AvailabilityQuery {
  serviceId: string;
  staffId?: string;
  locationId: string;
  dateFrom: string; // yyyy-MM-dd
  dateTo: string; // yyyy-MM-dd
}

export interface DaySlots {
  date: string;
  slots: Array<{ startTime: string; endTime: string; staffId: string | null; available: boolean }>;
}

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly generator: SlotGeneratorService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Resolve the UTC availability windows for one staff member on one calendar
   * date, applying weekly rules then date-specific overrides. Shared by slot
   * generation AND real-time booking validation.
   */
  async resolveWindows(params: {
    staffId: string;
    locationId: string;
    dateIso: string;
    timezone: string;
  }): Promise<TimeWindow[]> {
    const { staffId, locationId, dateIso, timezone } = params;

    // Date-specific override wins over weekly rules.
    const overrides = await this.prisma.availabilityOverride.findMany({
      where: {
        staffId,
        date: new Date(`${dateIso}T00:00:00Z`),
        OR: [{ locationId }, { locationId: null }],
      },
    });

    if (overrides.some((o) => o.isBlocked)) return []; // vacation / sick — fully blocked

    const timedOverrides = overrides.filter((o) => o.startTime && o.endTime && !o.isBlocked);
    if (timedOverrides.length > 0) {
      return timedOverrides.map((o) => ({
        start: zonedWallClockToUtc(dateIso, o.startTime as string, timezone),
        end: zonedWallClockToUtc(dateIso, o.endTime as string, timezone),
      }));
    }

    const dow = dayOfWeekInZone(dateIso, timezone);
    const rules = await this.prisma.availabilityRule.findMany({
      where: { staffId, locationId, dayOfWeek: dow },
      orderBy: { startTime: 'asc' },
    });
    return rules.map((r) => ({
      start: zonedWallClockToUtc(dateIso, r.startTime, timezone),
      end: zonedWallClockToUtc(dateIso, r.endTime, timezone),
    }));
  }

  /** Existing active bookings for a staff member overlapping a UTC range. */
  async loadBookings(staffId: string, rangeStart: Date, rangeEnd: Date): Promise<ExistingBooking[]> {
    const rows = await this.prisma.booking.findMany({
      where: {
        staffId,
        status: { in: ACTIVE_STATUSES },
        startTime: { lt: rangeEnd },
        endTime: { gt: rangeStart },
      },
      select: { startTime: true, endTime: true },
    });
    return rows.map((b) => ({ start: b.startTime, end: b.endTime }));
  }

  async getAvailability(query: AvailabilityQuery): Promise<DaySlots[]> {
    const service = await this.prisma.service.findFirst({
      where: { id: query.serviceId, deletedAt: null },
    });
    if (!service) throw new NotFoundException(`Service ${query.serviceId} not found`);

    const location = await this.prisma.location.findUnique({ where: { id: query.locationId } });
    if (!location) throw new NotFoundException(`Location ${query.locationId} not found`);

    const dates = eachDateIso(query.dateFrom, query.dateTo);
    if (dates.length === 0) throw new BadRequestException('dateTo must be on or after dateFrom');

    // Which staff to consider? Explicit staffId, otherwise everyone offering
    // this service at this location.
    let staffIds: string[];
    if (query.staffId) {
      staffIds = [query.staffId];
    } else {
      const staff = await this.prisma.staff.findMany({
        where: {
          isActive: true,
          staffServices: { some: { serviceId: query.serviceId } },
          staffLocations: { some: { locationId: query.locationId } },
        },
        select: { id: true },
      });
      staffIds = staff.map((s) => s.id);
    }

    const cacheKey = this.cacheKey(query, staffIds);
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached) as DaySlots[];

    const notBefore = new Date();
    const result: DaySlots[] = [];

    for (const dateIso of dates) {
      const daySlots: DaySlots['slots'] = [];
      for (const staffId of staffIds) {
        const windows = await this.resolveWindows({
          staffId,
          locationId: query.locationId,
          dateIso,
          timezone: location.timezone,
        });
        if (windows.length === 0) continue;

        const rangeStart = windows[0].start;
        const rangeEnd = windows[windows.length - 1].end;
        const existing = await this.loadBookings(staffId, rangeStart, rangeEnd);

        const generated = this.generator.generate({
          windows,
          durationMinutes: service.durationMinutes,
          bufferMinutes: service.bufferMinutes,
          existingBookings: existing,
          maxConcurrent: service.maxConcurrent,
          notBefore,
        });

        for (const slot of generated) {
          daySlots.push({
            startTime: formatInZone(slot.start, location.timezone),
            endTime: formatInZone(slot.end, location.timezone),
            staffId,
            available: slot.available,
          });
        }
      }
      // Chronological, then only surface a date entry if it has any slots.
      daySlots.sort((a, b) => a.startTime.localeCompare(b.startTime));
      result.push({ date: dateIso, slots: daySlots });
    }

    const ttl = this.config.get<number>('slotCache.ttlSeconds') ?? 300;
    await this.redis.setWithTtl(cacheKey, JSON.stringify(result), ttl);
    return result;
  }

  private cacheKey(query: AvailabilityQuery, staffIds: string[]): string {
    const staffPart = staffIds.length === 1 ? staffIds[0] : `multi-${staffIds.sort().join('_')}`;
    return `slots:service:${query.serviceId}:staff:${staffPart}:loc:${query.locationId}:${query.dateFrom}:${query.dateTo}`;
  }

  /** Invalidate every cached slot set that could include this staff member. */
  async invalidateForStaff(staffId: string): Promise<void> {
    await this.redis.delByPattern(`slots:*:staff:${staffId}:*`);
    await this.redis.delByPattern(`slots:*:staff:multi-*${staffId}*`);
  }

  /** Convenience for building a display date string from a UTC instant. */
  displayDate(utc: Date, timezone: string): string {
    return isoDateInZone(utc, timezone);
  }
}
