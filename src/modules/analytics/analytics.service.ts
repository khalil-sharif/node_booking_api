import { Injectable } from '@nestjs/common';
import { BookingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { hhMmToMinutes } from '../../common/time/time.util';

export interface AnalyticsRange {
  dateFrom?: string;
  dateTo?: string;
  locationId?: string;
  staffId?: string;
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  private rangeWhere(range: AnalyticsRange) {
    return {
      locationId: range.locationId,
      staffId: range.staffId,
      startTime: {
        gte: range.dateFrom ? new Date(range.dateFrom) : undefined,
        lte: range.dateTo ? new Date(range.dateTo) : undefined,
      },
    };
  }

  async bookings(range: AnalyticsRange) {
    const where = this.rangeWhere(range);

    const byStatus = await this.prisma.booking.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
    });
    const byService = await this.prisma.booking.groupBy({
      by: ['serviceId'],
      where,
      _count: { _all: true },
    });
    const byStaff = await this.prisma.booking.groupBy({
      by: ['staffId'],
      where,
      _count: { _all: true },
    });

    const total = byStatus.reduce((s, r) => s + r._count._all, 0);
    const canceled = byStatus.find((r) => r.status === BookingStatus.canceled)?._count._all ?? 0;
    const noShow = byStatus.find((r) => r.status === BookingStatus.no_show)?._count._all ?? 0;

    // Peak-hours heatmap (bookings per UTC hour of day).
    const peak = await this.prisma.$queryRaw<Array<{ hour: number; count: bigint }>>`
      SELECT EXTRACT(HOUR FROM start_time)::int AS hour, COUNT(*)::bigint AS count
      FROM bookings
      ${this.rawRangeFilter(range)}
      GROUP BY 1 ORDER BY 1`;

    // Average lead time (hours) between booking creation and appointment start.
    const lead = await this.prisma.$queryRaw<Array<{ avg_hours: number | null }>>`
      SELECT AVG(EXTRACT(EPOCH FROM (start_time - created_at)) / 3600.0) AS avg_hours
      FROM bookings
      ${this.rawRangeFilter(range)}`;

    return {
      total,
      byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
      byService: byService.map((r) => ({ serviceId: r.serviceId, count: r._count._all })),
      byStaff: byStaff.map((r) => ({ staffId: r.staffId, count: r._count._all })),
      cancellationRate: total ? Number((canceled / total).toFixed(4)) : 0,
      noShowRate: total ? Number((noShow / total).toFixed(4)) : 0,
      averageLeadTimeHours: lead[0]?.avg_hours != null ? Number(Number(lead[0].avg_hours).toFixed(2)) : null,
      peakHours: peak.map((p) => ({ hour: p.hour, count: Number(p.count) })),
    };
  }

  async revenue(range: AnalyticsRange) {
    // Only completed bookings count as realized revenue; add late-cancel fees.
    const completedWhere = { ...this.rangeWhere(range), status: BookingStatus.completed };

    const total = await this.prisma.booking.aggregate({
      where: completedWhere,
      _sum: { price: true },
    });
    const feeSum = await this.prisma.booking.aggregate({
      where: { ...this.rangeWhere(range), status: BookingStatus.canceled },
      _sum: { cancellationFee: true },
    });
    const byService = await this.prisma.booking.groupBy({
      by: ['serviceId'],
      where: completedWhere,
      _sum: { price: true },
      _count: { _all: true },
    });
    const byStaff = await this.prisma.booking.groupBy({
      by: ['staffId'],
      where: completedWhere,
      _sum: { price: true },
    });

    return {
      realizedRevenue: Number(total._sum.price ?? 0),
      lateCancellationFees: Number(feeSum._sum.cancellationFee ?? 0),
      byService: byService.map((r) => ({
        serviceId: r.serviceId,
        revenue: Number(r._sum.price ?? 0),
        count: r._count._all,
      })),
      byStaff: byStaff.map((r) => ({ staffId: r.staffId, revenue: Number(r._sum.price ?? 0) })),
    };
  }

  /**
   * Staff utilization = booked minutes / available minutes over the range.
   * Available minutes are approximated from the weekly availability rules across
   * the number of matching weekdays in the window.
   */
  async utilization(range: AnalyticsRange & { dateFrom: string; dateTo: string }) {
    const from = new Date(`${range.dateFrom}T00:00:00Z`);
    const to = new Date(`${range.dateTo}T23:59:59Z`);

    const staffFilter = range.staffId ? { id: range.staffId } : {};
    const staff = await this.prisma.staff.findMany({
      where: { isActive: true, ...staffFilter },
      include: { availabilityRules: true },
    });

    const results = [];
    for (const s of staff) {
      // Available minutes per weekday from rules.
      const minutesByDow = new Array(7).fill(0);
      for (const r of s.availabilityRules) {
        if (range.locationId && r.locationId !== range.locationId) continue;
        minutesByDow[r.dayOfWeek] += hhMmToMinutes(r.endTime) - hhMmToMinutes(r.startTime);
      }
      // Count each weekday occurrence in the range.
      let availableMinutes = 0;
      for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
        availableMinutes += minutesByDow[d.getUTCDay()];
      }

      const booked = await this.prisma.booking.findMany({
        where: {
          staffId: s.id,
          status: { in: [BookingStatus.completed, BookingStatus.confirmed, BookingStatus.in_progress] },
          startTime: { gte: from, lte: to },
        },
        select: { startTime: true, endTime: true },
      });
      const bookedMinutes = booked.reduce(
        (sum, b) => sum + (b.endTime.getTime() - b.startTime.getTime()) / 60000,
        0,
      );

      results.push({
        staffId: s.id,
        name: s.name,
        availableMinutes,
        bookedMinutes,
        utilization: availableMinutes ? Number((bookedMinutes / availableMinutes).toFixed(4)) : 0,
      });
    }
    return results;
  }

  async topCustomers(limit = 10) {
    const customers = await this.prisma.customer.findMany({
      orderBy: { totalSpent: 'desc' },
      take: limit,
    });
    const repeat = await this.prisma.customer.count({ where: { totalBookings: { gt: 1 } } });
    const totalCustomers = await this.prisma.customer.count();
    return {
      repeatRate: totalCustomers ? Number((repeat / totalCustomers).toFixed(4)) : 0,
      topCustomers: customers.map((c) => ({
        id: c.id,
        name: c.name,
        totalBookings: c.totalBookings,
        totalSpent: Number(c.totalSpent),
        noShowCount: c.noShowCount,
      })),
    };
  }

  // Build a Prisma.sql range filter for raw queries.
  private rawRangeFilter(range: AnalyticsRange) {
    const clauses: Prisma.Sql[] = [];
    if (range.dateFrom) clauses.push(Prisma.sql`start_time >= ${new Date(range.dateFrom)}`);
    if (range.dateTo) clauses.push(Prisma.sql`start_time <= ${new Date(range.dateTo)}`);
    if (range.locationId) clauses.push(Prisma.sql`location_id = ${range.locationId}`);
    if (range.staffId) clauses.push(Prisma.sql`staff_id = ${range.staffId}`);
    if (clauses.length === 0) return Prisma.empty;
    return Prisma.sql`WHERE ${Prisma.join(clauses, ' AND ')}`;
  }
}
