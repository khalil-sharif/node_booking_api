import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';

@Injectable()
export class ServicesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateServiceDto) {
    return this.prisma.service.create({
      data: {
        name: dto.name,
        description: dto.description,
        durationMinutes: dto.durationMinutes,
        bufferMinutes: dto.bufferMinutes ?? 0,
        price: dto.price != null ? new Prisma.Decimal(dto.price) : new Prisma.Decimal(0),
        currency: dto.currency ?? 'USD',
        categoryId: dto.categoryId,
        maxConcurrent: dto.maxConcurrent ?? 1,
        requiresStaff: dto.requiresStaff ?? true,
        color: dto.color,
      },
    });
  }

  async findAll(params: { categoryId?: string; includeInactive?: boolean }) {
    return this.prisma.service.findMany({
      where: {
        deletedAt: null,
        categoryId: params.categoryId,
        isActive: params.includeInactive ? undefined : true,
      },
      include: { category: true },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string) {
    const service = await this.prisma.service.findFirst({
      where: { id, deletedAt: null },
      include: { category: true, staffServices: { include: { staff: true } } },
    });
    if (!service) throw new NotFoundException(`Service ${id} not found`);
    return service;
  }

  async update(id: string, dto: UpdateServiceDto) {
    await this.findOne(id);
    const data: Prisma.ServiceUpdateInput = { ...dto } as any;
    if (dto.price != null) data.price = new Prisma.Decimal(dto.price);
    if (dto.categoryId !== undefined) {
      data.category = dto.categoryId ? { connect: { id: dto.categoryId } } : { disconnect: true };
      delete (data as any).categoryId;
    }
    return this.prisma.service.update({ where: { id }, data });
  }

  /** Soft delete — keeps historical bookings intact. */
  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.service.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
  }
}
