import { Injectable, NotFoundException } from '@nestjs/common';
import { IsHexColor, IsOptional, IsString, Length } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.service';

export class CreateCategoryDto {
  @IsString()
  @Length(1, 80)
  name: string;

  @IsOptional()
  @IsHexColor()
  color?: string;
}

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.category.findMany({ orderBy: { name: 'asc' } });
  }

  create(dto: CreateCategoryDto) {
    return this.prisma.category.create({ data: dto });
  }

  async remove(id: string) {
    const found = await this.prisma.category.findUnique({ where: { id } });
    if (!found) throw new NotFoundException(`Category ${id} not found`);
    return this.prisma.category.delete({ where: { id } });
  }
}
