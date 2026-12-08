import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { StockTransferStatus } from '../../generated/prisma/enums';
import type { Tx } from '../../shared/utils/transaction';

export interface LockedTransfer {
  id: string;
  transferNumber: string;
  status: StockTransferStatus;
  sourceLocationId: string;
  destinationLocationId: string;
}

export interface AccountedItemRow {
  id: string;
  quantityDispatched: number;
  quantityReceived: number;
  quantityDamaged: number;
  quantityMissing: number;
}

const locationSelect = { select: { id: true, code: true, name: true } } as const;

export const transferRepository = {
  async lockForUpdate(tx: Tx, id: string): Promise<LockedTransfer | null> {
    const rows = await tx.$queryRaw<LockedTransfer[]>(Prisma.sql`
      SELECT "id", "transferNumber", "status", "sourceLocationId", "destinationLocationId"
      FROM "StockTransfer" WHERE "id" = ${id}::uuid FOR UPDATE`);
    return rows[0] ?? null;
  },

  create(tx: Tx, data: Prisma.StockTransferUncheckedCreateInput) {
    return tx.stockTransfer.create({ data });
  },

  /** Compare-and-set status change; false when the row is no longer in the expected status. */
  async compareAndSetStatus(
    tx: Tx,
    id: string,
    expected: StockTransferStatus,
    data: Prisma.StockTransferUncheckedUpdateManyInput,
  ): Promise<boolean> {
    const result = await tx.stockTransfer.updateMany({ where: { id, status: expected }, data });
    return result.count === 1;
  },

  /** Items in productId order: the single, fixed lock ordering for every multi-row operation. */
  findItems(tx: Tx, transferId: string) {
    return tx.stockTransferItem.findMany({ where: { transferId }, orderBy: { productId: 'asc' } });
  },

  findItem(tx: Tx, id: string) {
    return tx.stockTransferItem.findUnique({ where: { id } });
  },

  async markDispatched(tx: Tx, itemId: string, quantity: number, unitCost: Prisma.Decimal | null): Promise<boolean> {
    const result = await tx.stockTransferItem.updateMany({
      where: { id: itemId, quantityDispatched: 0 },
      data: { quantityDispatched: quantity, unitCost },
    });
    return result.count === 1;
  },

  /** Atomic conditional accounting; null when received + damaged + missing would exceed dispatched. */
  async addAccountedQuantities(
    tx: Tx,
    itemId: string,
    transferId: string,
    received: number,
    damaged: number,
    missing: number,
  ): Promise<AccountedItemRow | null> {
    const rows = await tx.$queryRaw<AccountedItemRow[]>(Prisma.sql`
      UPDATE "StockTransferItem"
      SET "quantityReceived" = "quantityReceived" + ${received}::int,
          "quantityDamaged" = "quantityDamaged" + ${damaged}::int,
          "quantityMissing" = "quantityMissing" + ${missing}::int
      WHERE "id" = ${itemId}::uuid
        AND "transferId" = ${transferId}::uuid
        AND "quantityReceived" + "quantityDamaged" + "quantityMissing" + ${received + damaged + missing}::int
            <= "quantityDispatched"
      RETURNING "id", "quantityDispatched", "quantityReceived", "quantityDamaged", "quantityMissing"`);
    return rows[0] ?? null;
  },

  findDetail(id: string) {
    return prisma.stockTransfer.findUnique({
      where: { id },
      include: {
        sourceLocation: locationSelect,
        destinationLocation: locationSelect,
        items: { include: { product: { select: { sku: true, name: true } } }, orderBy: { product: { sku: 'asc' } } },
      },
    });
  },

  async list(where: Prisma.StockTransferWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.stockTransfer.findMany({
        where,
        skip,
        take,
        orderBy: [{ requestedAt: 'desc' }, { transferNumber: 'desc' }],
        include: { sourceLocation: locationSelect, destinationLocation: locationSelect },
      }),
      prisma.stockTransfer.count({ where }),
    ]);
    return { items, total };
  },
};
