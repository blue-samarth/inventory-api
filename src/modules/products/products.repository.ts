import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

const include = { category: true, brand: true } satisfies Prisma.ProductInclude;

export const productRepository = {
  create(data: Prisma.ProductUncheckedCreateInput) {
    return prisma.product.create({ data, include });
  },

  findById(id: string) {
    return prisma.product.findUnique({ where: { id }, include });
  },

  findByIds(ids: string[]) {
    return prisma.product.findMany({ where: { id: { in: ids } } });
  },

  findBySku(sku: string) {
    return prisma.product.findUnique({ where: { sku } });
  },

  async list(where: Prisma.ProductWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.product.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, include }),
      prisma.product.count({ where }),
    ]);
    return { items, total };
  },

  update(id: string, data: Prisma.ProductUncheckedUpdateInput) {
    return prisma.product.update({ where: { id }, data, include });
  },
};
