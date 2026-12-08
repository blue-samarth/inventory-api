import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

export const supplierRepository = {
  create(data: Prisma.SupplierCreateInput) {
    return prisma.supplier.create({ data });
  },

  findById(id: string, db: Prisma.TransactionClient = prisma) {
    return db.supplier.findUnique({ where: { id } });
  },

  findByCode(code: string) {
    return prisma.supplier.findUnique({ where: { code } });
  },

  findByName(name: string) {
    return prisma.supplier.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
  },

  async list(where: Prisma.SupplierWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.supplier.findMany({ where, skip, take, orderBy: { name: 'asc' } }),
      prisma.supplier.count({ where }),
    ]);
    return { items, total };
  },

  update(id: string, data: Prisma.SupplierUpdateInput) {
    return prisma.supplier.update({ where: { id }, data });
  },
};
