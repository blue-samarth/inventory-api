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

  findByBarcode(barcode: string) {
    return prisma.product.findUnique({ where: { barcode }, include });
  },

  listUoms(productId: string) {
    return prisma.productUom.findMany({ where: { productId }, orderBy: { factor: 'asc' } });
  },

  findUom(productId: string, unit: string) {
    return prisma.productUom.findUnique({ where: { productId_unit: { productId, unit } } });
  },

  createUom(productId: string, unit: string, factor: number) {
    return prisma.productUom.create({ data: { productId, unit, factor } });
  },

  async deleteUom(productId: string, unit: string): Promise<boolean> {
    const result = await prisma.productUom.deleteMany({ where: { productId, unit } });
    return result.count > 0;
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
