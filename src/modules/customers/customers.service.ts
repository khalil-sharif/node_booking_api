import { Injectable, NotFoundException } from '@nestjs/common';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.service';

export class CreateCustomerDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() notes?: string;
}

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateCustomerDto) {
    return this.prisma.customer.create({ data: dto });
  }

  /** Find by email or create a guest customer. Used by booking creation. */
  async findOrCreate(input: { id?: string; name?: string; email?: string; phone?: string }) {
    if (input.id) {
      const found = await this.prisma.customer.findUnique({ where: { id: input.id } });
      if (!found) throw new NotFoundException(`Customer ${input.id} not found`);
      return found;
    }
    if (!input.email) {
      throw new NotFoundException('Provide customerId or customer email to identify the customer');
    }
    const existing = await this.prisma.customer.findUnique({ where: { email: input.email } });
    if (existing) return existing;
    return this.prisma.customer.create({
      data: { name: input.name ?? input.email, email: input.email, phone: input.phone },
    });
  }

  findAll(search?: string) {
    return this.prisma.customer.findMany({
      where: search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id } });
    if (!c) throw new NotFoundException(`Customer ${id} not found`);
    return c;
  }

  async bookingHistory(id: string) {
    await this.findOne(id);
    return this.prisma.booking.findMany({
      where: { customerId: id },
      include: { service: true, staff: true, location: true },
      orderBy: { startTime: 'desc' },
    });
  }
}
