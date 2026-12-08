import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { PurchaseReturnStatus } from '../../generated/prisma/enums';
import type { Tx } from '../../shared/utils/transaction';

export interface LockedPurchaseReturn {
  id: string;
  returnNumber: string;
  status: PurchaseReturnStatus;
  locationId: string;
}

const include = { items: { orderBy: { productId: 'asc' as const } } };

export const purchaseReturnRepository = {
  async lockForUpdate(tx: Tx, id: string): Promise<LockedPurchaseReturn | null> {
    const rows = await tx.$queryRaw<LockedPurchaseReturn[]>(Prisma.sql`
      SELECT "id", "returnNumber", "status", "locationId" FROM "PurchaseReturn" WHERE "id" = ${id}::uuid FOR UPDATE`);
    return rows[0] ?? null;
  },

  create(tx: Tx, data: Prisma.PurchaseReturnUncheckedCreateInput) {
    return tx.purchaseReturn.create({ data, include });
  },

  /** Units on returns that still count against the PO (everything except cancelled). */
  async activelyReturned(tx: Tx, purchaseOrderId: string) {
    const rows = await tx.purchaseReturnItem.groupBy({
      by: ['productId'],
      where: { purchaseReturn: { purchaseOrderId, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]));
  },

  findItems(tx: Tx, purchaseReturnId: string) {
    return tx.purchaseReturnItem.findMany({ where: { purchaseReturnId }, orderBy: { productId: 'asc' } });
  },

  async compareAndSetStatus(tx: Tx, id: string, from: PurchaseReturnStatus, data: Prisma.PurchaseReturnUncheckedUpdateManyInput): Promise<boolean> {
    const r = await tx.purchaseReturn.updateMany({ where: { id, status: from }, data });
    return r.count === 1;
  },

  findById(id: string) {
    return prisma.purchaseReturn.findUnique({ where: { id }, include });
  },

  async list(where: Prisma.PurchaseReturnWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.purchaseReturn.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, include }),
      prisma.purchaseReturn.count({ where }),
    ]);
    return { items, total };
  },
};
