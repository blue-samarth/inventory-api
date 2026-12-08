import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { StockCountStatus } from '../../generated/prisma/enums';
import type { Tx } from '../../shared/utils/transaction';

export interface LockedStockCount {
  id: string;
  countNumber: string;
  status: StockCountStatus;
  locationId: string;
}

const itemsInclude = { items: { orderBy: { productId: 'asc' as const }, include: { product: { select: { sku: true, name: true } } } } };

export const stockCountRepository = {
  async lockForUpdate(tx: Tx, id: string): Promise<LockedStockCount | null> {
    const rows = await tx.$queryRaw<LockedStockCount[]>(Prisma.sql`
      SELECT "id", "countNumber", "status", "locationId" FROM "StockCount" WHERE "id" = ${id}::uuid FOR UPDATE`);
    return rows[0] ?? null;
  },

  create(tx: Tx, data: Prisma.StockCountUncheckedCreateInput) {
    return tx.stockCount.create({ data });
  },

  snapshotLines(tx: Tx, locationId: string, productIds?: string[]) {
    return tx.inventory.findMany({
      where: { locationId, ...(productIds ? { productId: { in: productIds } } : {}) },
      select: { productId: true, quantityOnHand: true },
      orderBy: { productId: 'asc' },
    });
  },

  async addItems(tx: Tx, stockCountId: string, items: { productId: string; systemQuantity: number }[]) {
    await tx.stockCountItem.createMany({ data: items.map((i) => ({ stockCountId, ...i })) });
  },

  findDetail(id: string) {
    return prisma.stockCount.findUnique({ where: { id }, include: itemsInclude });
  },

  findItems(tx: Tx, stockCountId: string) {
    return tx.stockCountItem.findMany({ where: { stockCountId }, orderBy: { productId: 'asc' } });
  },

  async setCounted(tx: Tx, stockCountId: string, productId: string, countedQuantity: number): Promise<boolean> {
    const r = await tx.stockCountItem.updateMany({ where: { stockCountId, productId }, data: { countedQuantity } });
    return r.count === 1;
  },

  async compareAndSetStatus(tx: Tx, id: string, from: StockCountStatus, data: Prisma.StockCountUncheckedUpdateManyInput): Promise<boolean> {
    const r = await tx.stockCount.updateMany({ where: { id, status: from }, data });
    return r.count === 1;
  },

  async list(where: Prisma.StockCountWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.stockCount.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      prisma.stockCount.count({ where }),
    ]);
    return { items, total };
  },
};
