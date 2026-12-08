import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import { escapeLike } from '../../shared/utils/escapeLike';
import type { Tx } from '../../shared/utils/transaction';

export interface InventoryRow {
  id: string;
  productId: string;
  locationId: string;
  quantityOnHand: number;
  quantityReserved: number;
  averageCost: Prisma.Decimal;
}

export interface LocationInventoryRow {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  reorderLevel: number;
  onHand: number;
  reserved: number;
  available: number;
}

export interface NewTransaction {
  productId: string;
  locationId: string;
  type: Prisma.InventoryTransactionCreateInput['type'];
  quantityChange: number;
  reservedChange: number;
  balanceAfter: number;
  reservedAfter: number;
  unitCost?: Prisma.Decimal | undefined;
  referenceType?: string | undefined;
  referenceId?: string | undefined;
  reason?: string | undefined;
}

export const inventoryRepository = {
  findProduct(tx: Tx, id: string) {
    return tx.product.findUnique({ where: { id }, select: { id: true, isActive: true, costPrice: true } });
  },

  findLocation(tx: Tx, id: string) {
    return tx.location.findUnique({ where: { id }, select: { id: true, isActive: true } });
  },

  findBalance(db: Tx, productId: string, locationId: string) {
    return db.inventory.findUnique({ where: { productId_locationId: { productId, locationId } } });
  },

  /**
   * Atomic upsert-increment. The only code path that raises quantityOnHand.
   * Maintains the weighted average cost: (onHand * avg + qty * cost) / (onHand + qty), rounded to 4 places.
   */
  async increaseOnHand(tx: Tx, productId: string, locationId: string, qty: number, unitCost: Prisma.Decimal): Promise<InventoryRow> {
    const cost = unitCost.toFixed(4);
    const rows = await tx.$queryRaw<InventoryRow[]>(Prisma.sql`
      INSERT INTO "Inventory" ("id", "productId", "locationId", "quantityOnHand", "quantityReserved", "averageCost", "updatedAt")
      VALUES (gen_random_uuid(), ${productId}::uuid, ${locationId}::uuid, ${qty}::int, 0, ${cost}::numeric, now())
      ON CONFLICT ("productId", "locationId") DO UPDATE
        SET "averageCost" = round(
              ("Inventory"."quantityOnHand" * "Inventory"."averageCost" + ${qty}::int * ${cost}::numeric)
              / ("Inventory"."quantityOnHand" + ${qty}::int), 4),
            "quantityOnHand" = "Inventory"."quantityOnHand" + ${qty}::int,
            "updatedAt" = now()
      RETURNING *`);
    const [row] = rows;
    if (!row) throw new Error('Inventory increase returned no row');
    return row;
  },

  /** Atomic conditional decrement; returns null when available stock is insufficient. */
  async decreaseOnHand(tx: Tx, productId: string, locationId: string, qty: number): Promise<InventoryRow | null> {
    const rows = await tx.$queryRaw<InventoryRow[]>(Prisma.sql`
      UPDATE "Inventory"
      SET "quantityOnHand" = "quantityOnHand" - ${qty}::int, "updatedAt" = now()
      WHERE "productId" = ${productId}::uuid
        AND "locationId" = ${locationId}::uuid
        AND "quantityOnHand" - "quantityReserved" >= ${qty}::int
      RETURNING *`);
    return rows[0] ?? null;
  },

  /** Atomic conditional reserve; null when available (onHand - reserved) is below qty. */
  async reserve(tx: Tx, productId: string, locationId: string, qty: number): Promise<InventoryRow | null> {
    const rows = await tx.$queryRaw<InventoryRow[]>(Prisma.sql`
      UPDATE "Inventory"
      SET "quantityReserved" = "quantityReserved" + ${qty}::int, "updatedAt" = now()
      WHERE "productId" = ${productId}::uuid
        AND "locationId" = ${locationId}::uuid
        AND "quantityOnHand" - "quantityReserved" >= ${qty}::int
      RETURNING *`);
    return rows[0] ?? null;
  },

  /** Atomic conditional release; null when less than qty is reserved. */
  async release(tx: Tx, productId: string, locationId: string, qty: number): Promise<InventoryRow | null> {
    const rows = await tx.$queryRaw<InventoryRow[]>(Prisma.sql`
      UPDATE "Inventory"
      SET "quantityReserved" = "quantityReserved" - ${qty}::int, "updatedAt" = now()
      WHERE "productId" = ${productId}::uuid
        AND "locationId" = ${locationId}::uuid
        AND "quantityReserved" >= ${qty}::int
      RETURNING *`);
    return rows[0] ?? null;
  },

  /** Atomic conditional decrement of onHand and reserved together; null when less than qty is reserved. */
  async consumeReserved(tx: Tx, productId: string, locationId: string, qty: number): Promise<InventoryRow | null> {
    const rows = await tx.$queryRaw<InventoryRow[]>(Prisma.sql`
      UPDATE "Inventory"
      SET "quantityOnHand" = "quantityOnHand" - ${qty}::int,
          "quantityReserved" = "quantityReserved" - ${qty}::int,
          "updatedAt" = now()
      WHERE "productId" = ${productId}::uuid
        AND "locationId" = ${locationId}::uuid
        AND "quantityReserved" >= ${qty}::int
      RETURNING *`);
    return rows[0] ?? null;
  },

  createTransaction(tx: Tx, data: NewTransaction) {
    return tx.inventoryTransaction.create({ data, omit: { seq: true } });
  },

  async listByProduct(productId: string) {
    return prisma.inventory.findMany({
      where: { productId },
      include: { location: { select: { code: true, name: true } } },
      orderBy: { location: { code: 'asc' } },
    });
  },

  async totals(where: Prisma.InventoryWhereInput) {
    const agg = await prisma.inventory.aggregate({
      where,
      _sum: { quantityOnHand: true, quantityReserved: true },
    });
    return { onHand: agg._sum.quantityOnHand ?? 0, reserved: agg._sum.quantityReserved ?? 0 };
  },

  async listHistory(where: Prisma.InventoryTransactionWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.inventoryTransaction.findMany({
        where,
        skip,
        take,
        orderBy: { seq: 'desc' },
        omit: { seq: true },
      }),
      prisma.inventoryTransaction.count({ where }),
    ]);
    return { items, total };
  },

  async listHistoryCursor(where: Prisma.InventoryTransactionWhereInput, before: bigint | undefined, take: number) {
    return prisma.inventoryTransaction.findMany({
      where: { ...where, ...(before !== undefined ? { seq: { lt: before } } : {}) },
      take: take + 1,
      orderBy: { seq: 'desc' },
    });
  },

  async listByLocation(
    locationId: string,
    opts: { search?: string; lowStockOnly: boolean; skip: number; take: number },
  ) {
    const conditions: Prisma.Sql[] = [Prisma.sql`i."locationId" = ${locationId}::uuid`];
    if (opts.search) {
      const like = `%${escapeLike(opts.search)}%`;
      conditions.push(Prisma.sql`(p."name" ILIKE ${like} ESCAPE '\\' OR p."sku" ILIKE ${like} ESCAPE '\\')`);
    }
    if (opts.lowStockOnly) {
      conditions.push(Prisma.sql`(i."quantityOnHand" - i."quantityReserved") <= p."reorderLevel"`);
    }
    const where = Prisma.join(conditions, ' AND ');

    const [items, countRows] = await Promise.all([
      prisma.$queryRaw<LocationInventoryRow[]>(Prisma.sql`
        SELECT i."productId", p."sku", p."name", p."unit", p."reorderLevel",
               i."quantityOnHand" AS "onHand",
               i."quantityReserved" AS "reserved",
               (i."quantityOnHand" - i."quantityReserved") AS "available"
        FROM "Inventory" i
        JOIN "Product" p ON p."id" = i."productId"
        WHERE ${where}
        ORDER BY p."name" ASC, p."id" ASC
        LIMIT ${opts.take} OFFSET ${opts.skip}`),
      prisma.$queryRaw<{ count: bigint }[]>(Prisma.sql`
        SELECT COUNT(*) AS "count"
        FROM "Inventory" i
        JOIN "Product" p ON p."id" = i."productId"
        WHERE ${where}`),
    ]);
    return { items, total: Number(countRows[0]?.count ?? 0) };
  },
};
