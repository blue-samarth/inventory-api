import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

export const categoryRepository = {
  create(data: Prisma.CategoryCreateInput) {
    return prisma.category.create({ data });
  },

  findById(id: string) {
    return prisma.category.findUnique({ where: { id } });
  },

  findByName(name: string) {
    return prisma.category.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
  },

  async list(where: Prisma.CategoryWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.category.findMany({ where, skip, take, orderBy: { name: 'asc' } }),
      prisma.category.count({ where }),
    ]);
    return { items, total };
  },

  update(id: string, data: Prisma.CategoryUpdateInput) {
    return prisma.category.update({ where: { id }, data });
  },

  countActiveProducts(id: string) {
    return prisma.product.count({ where: { categoryId: id, isActive: true } });
  },
};
