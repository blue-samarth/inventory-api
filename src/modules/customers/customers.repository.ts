import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

export const customerRepository = {
  create(data: Prisma.CustomerCreateInput) {
    return prisma.customer.create({ data });
  },

  findById(id: string) {
    return prisma.customer.findUnique({ where: { id } });
  },

  findByEmail(email: string) {
    return prisma.customer.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
  },

  async list(where: Prisma.CustomerWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.customer.findMany({ where, skip, take, orderBy: { name: 'asc' } }),
      prisma.customer.count({ where }),
    ]);
    return { items, total };
  },

  update(id: string, data: Prisma.CustomerUpdateInput) {
    return prisma.customer.update({ where: { id }, data });
  },
};
