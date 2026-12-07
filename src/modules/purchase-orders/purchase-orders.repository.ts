import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { PurchaseOrderStatus } from '../../generated/prisma/enums';
import type { Tx } from '../../shared/utils/transaction';
import { OPEN_STATUSES } from './purchaseOrder.transitions';

export interface LockedPurchaseOrder {
  id: string;
  poNumber: string;
  status: PurchaseOrderStatus;
  supplierId: string;
  destinationLocationId: string;
  notes: string | null;
}

export interface ReceivedItemRow {
  id: string;
  quantityOrdered: number;
  quantityReceived: number;
}

export interface NewItemRow {
  productId: string;
  quantityOrdered: number;
  unitCost: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

const detailInclude = {
  supplier: { select: { id: true, code: true, name: true } },
  destinationLocation: { select: { id: true, code: true, name: true } },
  items: { include: { product: { select: { sku: true, name: true } } }, orderBy: { product: { sku: 'asc' } } },
  receipts: { include: { items: { select: { quantityReceived: true } } }, orderBy: { receivedAt: 'asc' } },
} satisfies Prisma.PurchaseOrderInclude;

export const purchaseOrderRepository = {
  /** Row lock that serializes every state-changing operation on one purchase order. */
  async lockForUpdate(tx: Tx, id: string): Promise<LockedPurchaseOrder | null> {
    const rows = await tx.$queryRaw<LockedPurchaseOrder[]>(Prisma.sql`
      SELECT "id", "poNumber", "status", "supplierId", "destinationLocationId", "notes"
      FROM "PurchaseOrder" WHERE "id" = ${id}::uuid FOR UPDATE`);
    return rows[0] ?? null;
  },

  create(tx: Tx, data: Prisma.PurchaseOrderUncheckedCreateInput) {
    return tx.purchaseOrder.create({ data });
  },

  async replaceItems(tx: Tx, purchaseOrderId: string, items: NewItemRow[]) {
    await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId } });
    await tx.purchaseOrderItem.createMany({ data: items.map((i) => ({ ...i, purchaseOrderId })) });
  },

  updateHeader(tx: Tx, id: string, data: Prisma.PurchaseOrderUncheckedUpdateInput) {
    return tx.purchaseOrder.update({ where: { id }, data });
  },

  /** Compare-and-set status change. Returns false when the row is no longer in the expected status. */
  async compareAndSetStatus(
    tx: Tx,
    id: string,
    expected: PurchaseOrderStatus,
    data: Prisma.PurchaseOrderUncheckedUpdateManyInput,
  ): Promise<boolean> {
    const result = await tx.purchaseOrder.updateMany({ where: { id, status: expected }, data });
    return result.count === 1;
  },

  findItems(tx: Tx, purchaseOrderId: string) {
    return tx.purchaseOrderItem.findMany({ where: { purchaseOrderId } });
  },

  findItem(tx: Tx, id: string) {
    return tx.purchaseOrderItem.findUnique({ where: { id } });
  },

  /** Atomic conditional increment; null when it would exceed quantityOrdered. */
  async addReceivedQuantity(tx: Tx, itemId: string, purchaseOrderId: string, qty: number): Promise<ReceivedItemRow | null> {
    const rows = await tx.$queryRaw<ReceivedItemRow[]>(Prisma.sql`
      UPDATE "PurchaseOrderItem"
      SET "quantityReceived" = "quantityReceived" + ${qty}::int
      WHERE "id" = ${itemId}::uuid
        AND "purchaseOrderId" = ${purchaseOrderId}::uuid
        AND "quantityReceived" + ${qty}::int <= "quantityOrdered"
      RETURNING "id", "quantityOrdered", "quantityReceived"`);
    return rows[0] ?? null;
  },

  findDetail(id: string) {
    return prisma.purchaseOrder.findUnique({ where: { id }, include: detailInclude });
  },

  async list(where: Prisma.PurchaseOrderWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.purchaseOrder.findMany({
        where,
        skip,
        take,
        orderBy: [{ orderDate: 'desc' }, { poNumber: 'desc' }],
        include: {
          supplier: { select: { id: true, code: true, name: true } },
          destinationLocation: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.purchaseOrder.count({ where }),
    ]);
    return { items, total };
  },

  countOpenBySupplier(supplierId: string) {
    return prisma.purchaseOrder.count({ where: { supplierId, status: { in: [...OPEN_STATUSES] } } });
  },
};
