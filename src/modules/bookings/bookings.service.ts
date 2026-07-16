import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingStatus, Prisma, RecurringPattern } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CustomersService } from '../customers/customers.service';
import { AvailabilityService } from '../availability/availability.service';
import { SlotGeneratorService } from '../availability/slot-generator.service';
import { RemindersService } from '../reminders/reminders.service';
import { WaitlistService } from '../waitlist/waitlist.service';
import { hash32 } from '../../common/util/hash.util';
import {
  addMinutesUtc,
  intervalsOverlap,
  isoDateInZone,
  nextRecurrence,
} from '../../common/time/time.util';
import {
  CancelBookingDto,
  CreateBookingDto,
  CreateRecurringBookingDto,
  ListBookingsDto,
  RescheduleBookingDto,
  WalkInDto,
} from './dto/booking.dto';

const ACTIVE: BookingStatus[] = [
  BookingStatus.pending,
  BookingStatus.confirmed,
  BookingStatus.in_progress,
];

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly customers: CustomersService,
    private readonly availability: AvailabilityService,
    private readonly generator: SlotGeneratorService,
    private readonly reminders: RemindersService,
    private readonly waitlist: WaitlistService,
  ) {}

  // ──────────────────────────────────────────────────────────
  // Create
  // ──────────────────────────────────────────────────────────
  async create(dto: CreateBookingDto) {
    const { service, location } = await this.loadServiceAndLocation(
      dto.serviceId,
      dto.locationId,
    );

    const customer = await this.customers.findOrCreate({
      id: dto.customerId,
      name: dto.customerName,
      email: dto.customerEmail,
      phone: dto.customerPhone,
    });

    const start = this.parseStart(dto.startTime);
    const end = addMinutesUtc(start, service.durationMinutes);

    // Resolve staff (explicit or auto-assign).
    const staffId = service.requiresStaff
      ? await this.resolveStaff(dto, service.id, location, start, end)
      : (dto.staffId ?? null);

    const status = this.config.get<boolean>('policy.requireManualConfirmation')
      ? BookingStatus.pending
      : BookingStatus.confirmed;

    const booking = await this.createWithLock({
      customerId: customer.id,
      serviceId: service.id,
      staffId,
      locationId: location.id,
      start,
      end,
      price: service.price,
      maxConcurrent: service.maxConcurrent,
      timezone: location.timezone,
      status,
      notes: dto.notes,
    });

    await this.afterBookingCreated(booking.id, customer.id);
    return this.findOne(booking.id);
  }

  /**
   * Core race-safe insert. A PostgreSQL transaction-scoped advisory lock keyed
   * on (staff, day) serializes concurrent attempts for the same staff member,
   * and the conflict re-check runs inside that lock against committed rows.
   */
  private async createWithLock(input: {
    customerId: string;
    serviceId: string;
    staffId: string | null;
    locationId: string;
    start: Date;
    end: Date;
    price: Prisma.Decimal;
    maxConcurrent: number;
    timezone: string;
    status: BookingStatus;
    notes?: string;
    recurringGroupId?: string;
    isWalkIn?: boolean;
  }) {
    const lockA = hash32(`staff:${input.staffId ?? 'none'}`);
    const lockB = hash32(`day:${isoDateInZone(input.start, input.timezone)}`);

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent bookers on the same staff/day.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockA}::int, ${lockB}::int)`;

      if (input.staffId) {
        await this.assertBookableInTx(tx, {
          staffId: input.staffId,
          locationId: input.locationId,
          start: input.start,
          end: input.end,
          maxConcurrent: input.maxConcurrent,
          timezone: input.timezone,
        });
      }

      return tx.booking.create({
        data: {
          customerId: input.customerId,
          serviceId: input.serviceId,
          staffId: input.staffId,
          locationId: input.locationId,
          startTime: input.start,
          endTime: input.end,
          status: input.status,
          price: input.price,
          notes: input.notes,
          recurringGroupId: input.recurringGroupId,
          isWalkIn: input.isWalkIn ?? false,
        },
      });
    });
  }

  /** Real-time bookability check against committed data inside the tx/lock. */
  private async assertBookableInTx(
    tx: Prisma.TransactionClient,
    p: {
      staffId: string;
      locationId: string;
      start: Date;
      end: Date;
      maxConcurrent: number;
      timezone: string;
      ignoreBookingId?: string;
    },
  ) {
    const dateIso = isoDateInZone(p.start, p.timezone);
    const windows = await this.availability.resolveWindows({
      staffId: p.staffId,
      locationId: p.locationId,
      dateIso,
      timezone: p.timezone,
    });
    if (windows.length === 0) {
      throw new ConflictException('Staff is not available at the requested time');
    }

    const existing = await tx.booking.findMany({
      where: {
        staffId: p.staffId,
        status: { in: ACTIVE },
        id: p.ignoreBookingId ? { not: p.ignoreBookingId } : undefined,
        startTime: { lt: p.end },
        endTime: { gt: p.start },
      },
      select: { startTime: true, endTime: true },
    });

    const bookable = this.generator.isSlotBookable({
      windows,
      start: p.start,
      end: p.end,
      existingBookings: existing.map((b) => ({ start: b.startTime, end: b.endTime })),
      maxConcurrent: p.maxConcurrent,
    });
    if (!bookable) {
      throw new ConflictException('Requested slot is no longer available (double-booking prevented)');
    }
  }

  /** Pick an explicit or first-available staff member for the service. */
  private async resolveStaff(
    dto: CreateBookingDto,
    serviceId: string,
    location: { id: string; timezone: string },
    start: Date,
    end: Date,
  ): Promise<string> {
    const candidates = dto.staffId
      ? [dto.staffId]
      : (
          await this.prisma.staff.findMany({
            where: {
              isActive: true,
              staffServices: { some: { serviceId } },
              staffLocations: { some: { locationId: location.id } },
            },
            select: { id: true },
          })
        ).map((s) => s.id);

    if (candidates.length === 0) {
      throw new BadRequestException('No staff offers this service at this location');
    }

    const dateIso = isoDateInZone(start, location.timezone);
    for (const staffId of candidates) {
      const windows = await this.availability.resolveWindows({
        staffId,
        locationId: location.id,
        dateIso,
        timezone: location.timezone,
      });
      if (windows.length === 0) continue;
      const existing = await this.availability.loadBookings(staffId, start, end);
      const service = await this.prisma.service.findUnique({ where: { id: serviceId } });
      const ok = this.generator.isSlotBookable({
        windows,
        start,
        end,
        existingBookings: existing,
        maxConcurrent: service!.maxConcurrent,
      });
      if (ok) return staffId;
    }
    throw new ConflictException('No staff member is available for the requested slot');
  }

  private async afterBookingCreated(bookingId: string, customerId: string) {
    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (booking.staffId) await this.availability.invalidateForStaff(booking.staffId);
    await this.prisma.customer.update({
      where: { id: customerId },
      data: { totalBookings: { increment: 1 } },
    });
    await this.reminders.scheduleForBooking(booking);
  }

  // ──────────────────────────────────────────────────────────
  // Read
  // ──────────────────────────────────────────────────────────
  async list(dto: ListBookingsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const where: Prisma.BookingWhereInput = {
      customerId: dto.customerId,
      staffId: dto.staffId,
      serviceId: dto.serviceId,
      locationId: dto.locationId,
      status: dto.status,
      startTime: {
        gte: dto.dateFrom ? new Date(dto.dateFrom) : undefined,
        lte: dto.dateTo ? new Date(dto.dateTo) : undefined,
      },
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        include: { service: true, staff: true, location: true, customer: true },
        orderBy: { startTime: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.booking.count({ where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 } };
  }

  async findOne(id: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: { service: true, staff: true, location: true, customer: true, reminders: true },
    });
    if (!booking) throw new NotFoundException(`Booking ${id} not found`);
    return booking;
  }

  // ──────────────────────────────────────────────────────────
  // Lifecycle transitions
  // ──────────────────────────────────────────────────────────
  async confirm(id: string) {
    const booking = await this.findOne(id);
    if (booking.status !== BookingStatus.pending) {
      throw new BadRequestException(`Only pending bookings can be confirmed (is ${booking.status})`);
    }
    return this.prisma.booking.update({
      where: { id },
      data: { status: BookingStatus.confirmed },
    });
  }

  async complete(id: string) {
    const booking = await this.findOne(id);
    if ([BookingStatus.canceled, BookingStatus.no_show].includes(booking.status)) {
      throw new BadRequestException(`Cannot complete a ${booking.status} booking`);
    }
    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: BookingStatus.completed },
    });
    await this.prisma.customer.update({
      where: { id: booking.customerId },
      data: { totalSpent: { increment: booking.price } },
    });
    return updated;
  }

  async markNoShow(id: string) {
    const booking = await this.findOne(id);
    if (![BookingStatus.confirmed, BookingStatus.pending].includes(booking.status)) {
      throw new BadRequestException(`Cannot mark ${booking.status} booking as no-show`);
    }
    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: BookingStatus.no_show },
    });
    await this.prisma.customer.update({
      where: { id: booking.customerId },
      data: { noShowCount: { increment: 1 } },
    });
    await this.reminders.cancelForBooking(id);
    if (booking.staffId) await this.availability.invalidateForStaff(booking.staffId);
    return updated;
  }

  async cancel(id: string, dto: CancelBookingDto) {
    const booking = await this.findOne(id);
    if ([BookingStatus.canceled, BookingStatus.completed, BookingStatus.no_show].includes(booking.status)) {
      throw new BadRequestException(`Cannot cancel a ${booking.status} booking`);
    }

    const { fee } = this.evaluateCancellationPolicy(booking.startTime, Number(booking.price));

    const updated = await this.prisma.booking.update({
      where: { id },
      data: {
        status: BookingStatus.canceled,
        cancellationReason: dto.cancellationReason,
        cancellationFee: fee != null ? new Prisma.Decimal(fee) : null,
      },
    });

    await this.reminders.cancelForBooking(id);
    if (booking.staffId) await this.availability.invalidateForStaff(booking.staffId);

    // Notify waitlist that this service/staff/date has an opening.
    const location = await this.prisma.location.findUnique({ where: { id: booking.locationId } });
    await this.waitlist.enqueueOpening({
      serviceId: booking.serviceId,
      staffId: booking.staffId,
      locationId: booking.locationId,
      date: isoDateInZone(booking.startTime, location?.timezone ?? 'UTC'),
    });

    return updated;
  }

  /**
   * Apply the configured cancellation policy. Before the deadline: free. After:
   * either blocked entirely or charged a percentage-of-price fee.
   */
  evaluateCancellationPolicy(
    startTime: Date,
    price: number,
    now = new Date(),
  ): { late: boolean; fee: number | null } {
    const deadlineHours = this.config.get<number>('policy.cancellationDeadlineHours') ?? 24;
    const hoursUntil = (startTime.getTime() - now.getTime()) / (60 * 60 * 1000);
    if (hoursUntil >= deadlineHours) return { late: false, fee: null };

    if (this.config.get<boolean>('policy.blockLateCancellation')) {
      throw new ForbiddenException(
        `Cancellation window closed (must cancel at least ${deadlineHours}h in advance)`,
      );
    }
    const pct = this.config.get<number>('policy.lateCancellationFeePercent') ?? 50;
    return { late: true, fee: Math.round(((price * pct) / 100) * 100) / 100 };
  }

  async reschedule(id: string, dto: RescheduleBookingDto) {
    const booking = await this.findOne(id);
    if (!ACTIVE.includes(booking.status)) {
      throw new BadRequestException(`Cannot reschedule a ${booking.status} booking`);
    }
    const maxReschedules = this.config.get<number>('policy.maxReschedules') ?? 3;
    if (booking.rescheduleCount >= maxReschedules) {
      throw new ForbiddenException(`Reschedule limit reached (${maxReschedules})`);
    }

    const location = await this.prisma.location.findUniqueOrThrow({
      where: { id: booking.locationId },
    });
    const service = await this.prisma.service.findUniqueOrThrow({
      where: { id: booking.serviceId },
    });
    const newStart = this.parseStart(dto.startTime);
    const newEnd = addMinutesUtc(newStart, service.durationMinutes);
    const staffId = dto.staffId ?? booking.staffId;

    const created = await this.prisma.$transaction(async (tx) => {
      const lockA = hash32(`staff:${staffId ?? 'none'}`);
      const lockB = hash32(`day:${isoDateInZone(newStart, location.timezone)}`);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockA}::int, ${lockB}::int)`;

      if (staffId) {
        await this.assertBookableInTx(tx, {
          staffId,
          locationId: booking.locationId,
          start: newStart,
          end: newEnd,
          maxConcurrent: service.maxConcurrent,
          timezone: location.timezone,
          ignoreBookingId: booking.id,
        });
      }

      // Release the old slot.
      await tx.booking.update({
        where: { id: booking.id },
        data: { status: BookingStatus.canceled, cancellationReason: 'Rescheduled' },
      });

      // Create the replacement, linked to the original.
      return tx.booking.create({
        data: {
          customerId: booking.customerId,
          serviceId: booking.serviceId,
          staffId,
          locationId: booking.locationId,
          startTime: newStart,
          endTime: newEnd,
          status: booking.status === BookingStatus.pending ? BookingStatus.pending : BookingStatus.confirmed,
          price: booking.price,
          notes: booking.notes,
          rescheduledFromId: booking.id,
          rescheduleCount: booking.rescheduleCount + 1,
          recurringGroupId: booking.recurringGroupId,
        },
      });
    });

    await this.reminders.cancelForBooking(booking.id);
    await this.reminders.scheduleForBooking(created);
    if (booking.staffId) await this.availability.invalidateForStaff(booking.staffId);
    if (staffId && staffId !== booking.staffId) await this.availability.invalidateForStaff(staffId);
    return this.findOne(created.id);
  }

  // ──────────────────────────────────────────────────────────
  // Recurring
  // ──────────────────────────────────────────────────────────
  async createRecurring(dto: CreateRecurringBookingDto) {
    const { service, location } = await this.loadServiceAndLocation(dto.serviceId, dto.locationId);
    const customer = await this.customers.findOrCreate({
      id: dto.customerId,
      name: dto.customerName,
      email: dto.customerEmail,
    });

    const firstStart = this.parseStart(dto.startTime);
    const endDate = new Date(`${dto.endDate}T23:59:59Z`);

    const group = await this.prisma.recurringBooking.create({
      data: {
        pattern: dto.pattern as RecurringPattern,
        startDate: firstStart,
        endDate,
      },
    });

    const created: string[] = [];
    const skipped: string[] = [];
    let occurrence = firstStart;
    // Cap iterations to avoid runaway ranges.
    for (let i = 0; i < 366 && occurrence.getTime() <= endDate.getTime(); i++) {
      const start = occurrence;
      const end = addMinutesUtc(start, service.durationMinutes);
      try {
        const booking = await this.createWithLock({
          customerId: customer.id,
          serviceId: service.id,
          staffId: dto.staffId,
          locationId: location.id,
          start,
          end,
          price: service.price,
          maxConcurrent: service.maxConcurrent,
          timezone: location.timezone,
          status: BookingStatus.confirmed,
          notes: dto.notes,
          recurringGroupId: group.id,
        });
        created.push(booking.id);
        await this.reminders.scheduleForBooking(booking);
      } catch (e) {
        // Skip unavailable dates (holiday override, conflict) but keep the series going.
        skipped.push(isoDateInZone(start, location.timezone));
        this.logger.debug(`Recurring: skipped ${start.toISOString()} (${(e as Error).message})`);
      }
      occurrence = nextRecurrence(occurrence, dto.pattern);
    }

    await this.prisma.recurringBooking.update({
      where: { id: group.id },
      data: { nextOccurrence: occurrence.getTime() <= endDate.getTime() ? occurrence : null },
    });
    await this.prisma.customer.update({
      where: { id: customer.id },
      data: { totalBookings: { increment: created.length } },
    });
    if (dto.staffId) await this.availability.invalidateForStaff(dto.staffId);

    return { recurringGroupId: group.id, createdCount: created.length, created, skipped };
  }

  async cancelRecurringGroup(groupId: string, dto: CancelBookingDto) {
    const bookings = await this.prisma.booking.findMany({
      where: { recurringGroupId: groupId, status: { in: ACTIVE } },
    });
    if (bookings.length === 0) throw new NotFoundException(`No active bookings for group ${groupId}`);
    for (const b of bookings) {
      await this.cancel(b.id, dto).catch(() => undefined);
    }
    return { canceled: bookings.length };
  }

  // ──────────────────────────────────────────────────────────
  // Walk-in
  // ──────────────────────────────────────────────────────────
  async walkIn(dto: WalkInDto) {
    const { service, location } = await this.loadServiceAndLocation(dto.serviceId, dto.locationId);
    const customer = await this.customers.findOrCreate({
      id: dto.customerId,
      name: dto.customerName,
      email: dto.customerEmail,
    });
    const start = new Date();
    const end = addMinutesUtc(start, service.durationMinutes);
    const booking = await this.prisma.booking.create({
      data: {
        customerId: customer.id,
        serviceId: service.id,
        staffId: dto.staffId,
        locationId: location.id,
        startTime: start,
        endTime: end,
        status: BookingStatus.in_progress,
        price: service.price,
        isWalkIn: true,
      },
    });
    await this.prisma.customer.update({
      where: { id: customer.id },
      data: { totalBookings: { increment: 1 } },
    });
    if (dto.staffId) await this.availability.invalidateForStaff(dto.staffId);
    return this.findOne(booking.id);
  }

  // ──────────────────────────────────────────────────────────
  // Helpers
  // ──────────────────────────────────────────────────────────
  private async loadServiceAndLocation(serviceId: string, locationId: string) {
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, deletedAt: null },
    });
    if (!service) throw new NotFoundException(`Service ${serviceId} not found`);
    const location = await this.prisma.location.findUnique({ where: { id: locationId } });
    if (!location) throw new NotFoundException(`Location ${locationId} not found`);
    return { service, location };
  }

  private parseStart(iso: string): Date {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) throw new BadRequestException(`Invalid startTime "${iso}"`);
    return d;
  }

  /** Exposed for reminders worker / conflict utilities. */
  bookingsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
    return intervalsOverlap(aStart, aEnd, bStart, bEnd);
  }
}
