import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { hhMmToMinutes } from '../../common/time/time.util';
import {
  AddOverridesDto,
  CreateStaffDto,
  SetAvailabilityDto,
  UpdateStaffDto,
} from './dto/staff.dto';

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async create(dto: CreateStaffDto) {
    return this.prisma.staff.create({
      data: {
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        avatarUrl: dto.avatarUrl,
        bio: dto.bio,
        staffServices: dto.serviceIds
          ? { create: dto.serviceIds.map((serviceId) => ({ serviceId })) }
          : undefined,
        staffLocations: dto.locationIds
          ? { create: dto.locationIds.map((locationId) => ({ locationId })) }
          : undefined,
      },
      include: { staffServices: true, staffLocations: true },
    });
  }

  findAll(params: { serviceId?: string; locationId?: string; includeInactive?: boolean }) {
    return this.prisma.staff.findMany({
      where: {
        isActive: params.includeInactive ? undefined : true,
        staffServices: params.serviceId ? { some: { serviceId: params.serviceId } } : undefined,
        staffLocations: params.locationId
          ? { some: { locationId: params.locationId } }
          : undefined,
      },
      include: { staffServices: { include: { service: true } }, staffLocations: true },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string) {
    const staff = await this.prisma.staff.findUnique({
      where: { id },
      include: {
        staffServices: { include: { service: true } },
        staffLocations: { include: { location: true } },
        availabilityRules: true,
      },
    });
    if (!staff) throw new NotFoundException(`Staff ${id} not found`);
    return staff;
  }

  async update(id: string, dto: UpdateStaffDto) {
    await this.findOne(id);
    return this.prisma.$transaction(async (tx) => {
      if (dto.serviceIds) {
        await tx.staffService.deleteMany({ where: { staffId: id } });
        await tx.staffService.createMany({
          data: dto.serviceIds.map((serviceId) => ({ staffId: id, serviceId })),
        });
      }
      if (dto.locationIds) {
        await tx.staffLocation.deleteMany({ where: { staffId: id } });
        await tx.staffLocation.createMany({
          data: dto.locationIds.map((locationId) => ({ staffId: id, locationId })),
        });
      }
      return tx.staff.update({
        where: { id },
        data: {
          name: dto.name,
          email: dto.email,
          phone: dto.phone,
          avatarUrl: dto.avatarUrl,
          bio: dto.bio,
          isActive: dto.isActive,
        },
        include: { staffServices: true, staffLocations: true },
      });
    });
  }

  /** Replace the full weekly availability rule set for a staff member. */
  async setAvailability(id: string, dto: SetAvailabilityDto) {
    await this.findOne(id);
    for (const r of dto.rules) {
      if (hhMmToMinutes(r.endTime) <= hhMmToMinutes(r.startTime)) {
        throw new BadRequestException(
          `Rule for day ${r.dayOfWeek}: endTime must be after startTime`,
        );
      }
    }
    await this.prisma.$transaction([
      this.prisma.availabilityRule.deleteMany({ where: { staffId: id } }),
      this.prisma.availabilityRule.createMany({
        data: dto.rules.map((r) => ({
          staffId: id,
          locationId: r.locationId,
          dayOfWeek: r.dayOfWeek,
          startTime: r.startTime,
          endTime: r.endTime,
        })),
      }),
    ]);
    await this.invalidateStaffCache(id);
    return this.prisma.availabilityRule.findMany({ where: { staffId: id } });
  }

  async addOverrides(id: string, dto: AddOverridesDto) {
    await this.findOne(id);
    const created = await this.prisma.$transaction(
      dto.overrides.map((o) =>
        this.prisma.availabilityOverride.create({
          data: {
            staffId: id,
            locationId: o.locationId,
            date: new Date(`${o.date}T00:00:00Z`),
            startTime: o.startTime,
            endTime: o.endTime,
            isBlocked: o.isBlocked ?? false,
            reason: o.reason,
          },
        }),
      ),
    );
    await this.invalidateStaffCache(id);
    return created;
  }

  private async invalidateStaffCache(staffId: string) {
    await this.redis.delByPattern(`slots:*:staff:${staffId}:*`);
  }
}
