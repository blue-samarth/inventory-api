import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

export const locationRepository = {
  create(data: Prisma.LocationCreateInput) {
    return prisma.location.create({ data });
  },

  findById(id: string) {
    return prisma.location.findUnique({ where: { id } });
  },

  findByCode(code: string) {
    return prisma.location.findUnique({ where: { code } });
  },

  async list(where: Prisma.LocationWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.location.findMany({ where, skip, take, orderBy: { code: 'asc' } }),
      prisma.location.count({ where }),
    ]);
    return { items, total };
  },

  update(id: string, data: Prisma.LocationUpdateInput) {
    return prisma.location.update({ where: { id }, data });
  },
};
