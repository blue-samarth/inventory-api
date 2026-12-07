import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

export const brandRepository = {
  create(data: Prisma.BrandCreateInput) {
    return prisma.brand.create({ data });
  },

  findById(id: string) {
    return prisma.brand.findUnique({ where: { id } });
  },

  findByName(name: string) {
    return prisma.brand.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
  },

  async list(where: Prisma.BrandWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.brand.findMany({ where, skip, take, orderBy: { name: 'asc' } }),
      prisma.brand.count({ where }),
    ]);
    return { items, total };
  },

  update(id: string, data: Prisma.BrandUpdateInput) {
    return prisma.brand.update({ where: { id }, data });
  },

  countActiveProducts(id: string) {
    return prisma.product.count({ where: { brandId: id, isActive: true } });
  },
};
