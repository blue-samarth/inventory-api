import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';

export const auditLogRepository = {
  create(data: Prisma.AuditLogUncheckedCreateInput) {
    return prisma.auditLog.create({ data, omit: { seq: true } });
  },

  list(where: Prisma.AuditLogWhereInput, before: bigint | undefined, take: number) {
    return prisma.auditLog.findMany({
      where: { ...where, ...(before !== undefined ? { seq: { lt: before } } : {}) },
      orderBy: { seq: 'desc' },
      take: take + 1,
    });
  },
};
