import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { IsObject, IsOptional, IsString, Length } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.service';

export class CreateLocationDto {
  @IsString()
  @Length(1, 120)
  name: string;

  @IsOptional()
  @IsObject()
  addressJson?: Record<string, unknown>;

  @IsString()
  timezone: string; // IANA, e.g. "America/New_York"

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsObject()
  businessHoursJson?: Record<string, unknown>;
}

export class UpdateLocationDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsObject() addressJson?: Record<string, unknown>;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsObject() businessHoursJson?: Record<string, unknown>;
}

@Injectable()
export class LocationsService {
  constructor(private readonly prisma: PrismaService) {}

  private assertValidTimezone(tz: string) {
    try {
      // Throws RangeError for invalid IANA identifiers.
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
    } catch {
      throw new BadRequestException(`Invalid IANA timezone: "${tz}"`);
    }
  }

  create(dto: CreateLocationDto) {
    this.assertValidTimezone(dto.timezone);
    return this.prisma.location.create({ data: dto as any });
  }

  findAll() {
    return this.prisma.location.findMany({ orderBy: { name: 'asc' } });
  }

  async findOne(id: string) {
    const loc = await this.prisma.location.findUnique({ where: { id } });
    if (!loc) throw new NotFoundException(`Location ${id} not found`);
    return loc;
  }

  async update(id: string, dto: UpdateLocationDto) {
    await this.findOne(id);
    if (dto.timezone) this.assertValidTimezone(dto.timezone);
    return this.prisma.location.update({ where: { id }, data: dto as any });
  }
}
