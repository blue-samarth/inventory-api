import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';

/*
 * Read-only reporting queries. Everything is parameterized (Prisma.sql) and every aggregate is cast in SQL
 * (::int for counts, ::text for money rounded to 2 decimals) so no BigInt or Decimal object reaches JSON.
 */

const TRUE_SQL = Prisma.sql`TRUE`;
const NOTHING = Prisma.empty;

const and = (conditions: Prisma.Sql[]): Prisma.Sql => (conditions.length > 0 ? Prisma.join(conditions, ' AND ') : TRUE_SQL);
const money = (expr: Prisma.Sql): Prisma.Sql => Prisma.sql`ROUND(COALESCE(${expr}, 0), 2)::text`;

async function runPaged<T>(groups: Prisma.Sql, orderBy: Prisma.Sql, skip: number, take: number) {
  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<T[]>(Prisma.sql`SELECT * FROM (${groups}) g ORDER BY ${orderBy} LIMIT ${take} OFFSET ${skip}`),
    prisma.$queryRaw<{ count: number }[]>(Prisma.sql`SELECT COUNT(*)::int AS "count" FROM (${groups}) g`),
  ]);
  return { rows, total: counts[0]?.count ?? 0 };
}

export interface InTransitRow {
  transferId: string;
  transferNumber: string;
  status: string;
  sourceCode: string;
  destinationCode: string;
  productId: string;
  sku: string;
  inTransit: number;
  unitCost: string;
  value: string;
}

// ---------------------------------------------------------------- inventory summary

export interface StockTotals {
  distinctProducts: number;
  onHand: number;
  reserved: number;
  available: number;
}
export interface InventoryGroupRow extends StockTotals {
  id: string;
  code: string | null;
  name: string;
}

const stockMetrics = Prisma.sql`
  COUNT(DISTINCT i."productId")::int AS "distinctProducts",
  COALESCE(SUM(i."quantityOnHand"), 0)::int AS "onHand",
  COALESCE(SUM(i."quantityReserved"), 0)::int AS "reserved",
  COALESCE(SUM(i."quantityOnHand" - i."quantityReserved"), 0)::int AS "available"`;

export const reportsRepository = {
  async inventorySummary(
    groupBy: 'location' | 'product' | 'category',
    f: { locationId?: string | undefined; categoryId?: string | undefined; brandId?: string | undefined },
    skip: number,
    take: number,
  ) {
    const conditions: Prisma.Sql[] = [];
    if (f.locationId) conditions.push(Prisma.sql`i."locationId" = ${f.locationId}::uuid`);
    if (f.categoryId) conditions.push(Prisma.sql`p."categoryId" = ${f.categoryId}::uuid`);
    if (f.brandId) conditions.push(Prisma.sql`p."brandId" = ${f.brandId}::uuid`);
    const source = Prisma.sql`
      FROM "Inventory" i
      JOIN "Product" p ON p."id" = i."productId"
      JOIN "Location" l ON l."id" = i."locationId"
      JOIN "Category" c ON c."id" = p."categoryId"
      WHERE ${and(conditions)}`;

    const grouping = {
      location: { select: Prisma.sql`l."id"::text AS "id", l."code" AS "code", l."name" AS "name"`, by: Prisma.sql`l."id", l."code", l."name"`, order: Prisma.sql`"code" ASC, "id" ASC` },
      product: { select: Prisma.sql`p."id"::text AS "id", p."sku" AS "code", p."name" AS "name"`, by: Prisma.sql`p."id", p."sku", p."name"`, order: Prisma.sql`"code" ASC, "id" ASC` },
      category: { select: Prisma.sql`c."id"::text AS "id", NULL::text AS "code", c."name" AS "name"`, by: Prisma.sql`c."id", c."name"`, order: Prisma.sql`"name" ASC, "id" ASC` },
    }[groupBy];

    const groups = Prisma.sql`SELECT ${grouping.select}, ${stockMetrics} ${source} GROUP BY ${grouping.by}`;
    const [paged, totals] = await Promise.all([
      runPaged<InventoryGroupRow>(groups, grouping.order, skip, take),
      prisma.$queryRaw<StockTotals[]>(Prisma.sql`SELECT ${stockMetrics} ${source}`),
    ]);
    return { ...paged, totals: totals[0] ?? { distinctProducts: 0, onHand: 0, reserved: 0, available: 0 } };
  },

  // ---------------------------------------------------------------- low stock

  async lowStock(
    f: { locationId?: string | undefined; categoryId?: string | undefined; brandId?: string | undefined },
    skip: number,
    take: number,
  ) {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`p."isActive" = true`,
      Prisma.sql`(i."quantityOnHand" - i."quantityReserved") <= p."reorderLevel"`,
    ];
    if (f.locationId) conditions.push(Prisma.sql`i."locationId" = ${f.locationId}::uuid`);
    if (f.categoryId) conditions.push(Prisma.sql`p."categoryId" = ${f.categoryId}::uuid`);
    if (f.brandId) conditions.push(Prisma.sql`p."brandId" = ${f.brandId}::uuid`);

    // With a location filter, active products with a reorder level but no stock row there count as 0 on hand.
    let withoutRow: Prisma.Sql = NOTHING;
    if (f.locationId) {
      const extra: Prisma.Sql[] = [
        Prisma.sql`l."id" = ${f.locationId}::uuid`,
        Prisma.sql`p."isActive" = true`,
        Prisma.sql`p."reorderLevel" > 0`,
        Prisma.sql`NOT EXISTS (SELECT 1 FROM "Inventory" x WHERE x."productId" = p."id" AND x."locationId" = l."id")`,
      ];
      if (f.categoryId) extra.push(Prisma.sql`p."categoryId" = ${f.categoryId}::uuid`);
      if (f.brandId) extra.push(Prisma.sql`p."brandId" = ${f.brandId}::uuid`);
      withoutRow = Prisma.sql`
        UNION ALL
        SELECT l."id"::text, l."code", p."id"::text, p."sku", p."name", 0, 0, 0, p."reorderLevel"
        FROM "Product" p CROSS JOIN "Location" l
        WHERE ${and(extra)}`;
    }

    const groups = Prisma.sql`
      SELECT low.*, GREATEST(low."reorderLevel" - low."available", 0)::int AS "shortfall" FROM (
        SELECT l."id"::text AS "locationId", l."code" AS "locationCode", p."id"::text AS "productId", p."sku" AS "sku", p."name" AS "name",
               i."quantityOnHand" AS "onHand", i."quantityReserved" AS "reserved",
               (i."quantityOnHand" - i."quantityReserved") AS "available", p."reorderLevel" AS "reorderLevel"
        FROM "Inventory" i
        JOIN "Product" p ON p."id" = i."productId"
        JOIN "Location" l ON l."id" = i."locationId"
        WHERE ${and(conditions)}
        ${withoutRow}
      ) low`;
    return runPaged<LowStockRow>(groups, Prisma.sql`"shortfall" DESC, "sku" ASC, "locationCode" ASC`, skip, take);
  },

  // ---------------------------------------------------------------- stock valuation

  async stockValuation(
    f: { locationId?: string | undefined; categoryId?: string | undefined; method?: 'current-cost' | 'weighted-average' | undefined },
    skip: number,
    take: number,
  ) {
    const conditions: Prisma.Sql[] = [];
    if (f.locationId) conditions.push(Prisma.sql`i."locationId" = ${f.locationId}::uuid`);
    if (f.categoryId) conditions.push(Prisma.sql`p."categoryId" = ${f.categoryId}::uuid`);
    const source = Prisma.sql`
      FROM "Inventory" i
      JOIN "Product" p ON p."id" = i."productId"
      JOIN "Location" l ON l."id" = i."locationId"
      WHERE ${and(conditions)}`;
    const cost = f.method === 'weighted-average' ? Prisma.sql`i."averageCost"` : Prisma.sql`p."costPrice"`;
    const metrics = Prisma.sql`
      COALESCE(SUM(i."quantityOnHand"), 0)::int AS "onHandUnits",
      ${money(Prisma.sql`SUM(i."quantityOnHand" * ${cost})`)} AS "costValue",
      ${money(Prisma.sql`SUM(i."quantityOnHand" * p."unitPrice")`)} AS "retailValue",
      ${money(Prisma.sql`SUM(i."quantityOnHand" * (p."unitPrice" - ${cost}))`)} AS "potentialMargin"`;

    const groups = Prisma.sql`
      SELECT l."id"::text AS "id", l."code" AS "code", l."name" AS "name", ${metrics} ${source}
      GROUP BY l."id", l."code", l."name"`;
    const [paged, totals] = await Promise.all([
      runPaged<ValuationRow>(groups, Prisma.sql`"code" ASC, "id" ASC`, skip, take),
      prisma.$queryRaw<ValuationTotals[]>(Prisma.sql`SELECT ${metrics} ${source}`),
    ]);
    return {
      ...paged,
      totals: totals[0] ?? { onHandUnits: 0, costValue: '0.00', retailValue: '0.00', potentialMargin: '0.00' },
    };
  },

  // ---------------------------------------------------------------- stock in transit

  async inTransit(
    f: { sourceLocationId?: string | undefined; destinationLocationId?: string | undefined; productId?: string | undefined },
    skip: number,
    take: number,
  ) {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`t."status" IN ('DISPATCHED', 'PARTIALLY_RECEIVED')`,
      Prisma.sql`(ti."quantityDispatched" - ti."quantityReceived" - ti."quantityDamaged" - ti."quantityMissing") > 0`,
    ];
    if (f.sourceLocationId) conditions.push(Prisma.sql`t."sourceLocationId" = ${f.sourceLocationId}::uuid`);
    if (f.destinationLocationId) conditions.push(Prisma.sql`t."destinationLocationId" = ${f.destinationLocationId}::uuid`);
    if (f.productId) conditions.push(Prisma.sql`ti."productId" = ${f.productId}::uuid`);
    const units = Prisma.sql`(ti."quantityDispatched" - ti."quantityReceived" - ti."quantityDamaged" - ti."quantityMissing")`;
    const source = Prisma.sql`
      FROM "StockTransferItem" ti
      JOIN "StockTransfer" t ON t."id" = ti."transferId"
      JOIN "Location" src ON src."id" = t."sourceLocationId"
      JOIN "Location" dst ON dst."id" = t."destinationLocationId"
      JOIN "Product" p ON p."id" = ti."productId"
      WHERE ${and(conditions)}`;
    const rows = Prisma.sql`
      SELECT t."id"::text AS "transferId", t."transferNumber" AS "transferNumber", t."status"::text AS "status",
             src."code" AS "sourceCode", dst."code" AS "destinationCode", p."id"::text AS "productId", p."sku" AS "sku",
             ${units}::int AS "inTransit",
             ROUND(COALESCE(ti."unitCost", 0), 4)::text AS "unitCost",
             ${money(Prisma.sql`${units} * COALESCE(ti."unitCost", 0)`)} AS "value"
      ${source}`;
    const [paged, totals] = await Promise.all([
      runPaged<InTransitRow>(rows, Prisma.sql`"transferNumber" ASC, "sku" ASC`, skip, take),
      prisma.$queryRaw<{ units: number; value: string }[]>(Prisma.sql`
        SELECT COALESCE(SUM(${units}), 0)::int AS "units", ${money(Prisma.sql`SUM(${units} * COALESCE(ti."unitCost", 0))`)} AS "value" ${source}`),
    ]);
    return { ...paged, totals: totals[0] ?? { units: 0, value: '0.00' } };
  },

  // ---------------------------------------------------------------- sales summary

  async salesSummary(
    f: { from?: Date | undefined; to?: Date | undefined; locationId?: string | undefined },
    groupBy: 'location' | 'day',
    skip: number,
    take: number,
  ) {
    const fulfilled: Prisma.Sql[] = [Prisma.sql`o."status" = 'FULFILLED'`];
    const cancelled: Prisma.Sql[] = [Prisma.sql`o."status" = 'CANCELLED'`];
    if (f.from) {
      fulfilled.push(Prisma.sql`o."fulfilledAt" >= ${f.from.toISOString()}::timestamp`);
      cancelled.push(Prisma.sql`o."cancelledAt" >= ${f.from.toISOString()}::timestamp`);
    }
    if (f.to) {
      fulfilled.push(Prisma.sql`o."fulfilledAt" <= ${f.to.toISOString()}::timestamp`);
      cancelled.push(Prisma.sql`o."cancelledAt" <= ${f.to.toISOString()}::timestamp`);
    }
    if (f.locationId) {
      fulfilled.push(Prisma.sql`o."locationId" = ${f.locationId}::uuid`);
      cancelled.push(Prisma.sql`o."locationId" = ${f.locationId}::uuid`);
    }

    const ord = Prisma.sql`
      ord AS (
        SELECT o."id", o."locationId", o."fulfilledAt", o."totalAmount",
               (SELECT COALESCE(SUM(soi."quantity"), 0)::int FROM "SalesOrderItem" soi WHERE soi."salesOrderId" = o."id") AS "items"
        FROM "SalesOrder" o WHERE ${and(fulfilled)}
      )`;
    const metrics = Prisma.sql`
      COUNT(*)::int AS "orderCount",
      COALESCE(SUM(ord."items"), 0)::int AS "itemsSold",
      ${money(Prisma.sql`SUM(ord."totalAmount")`)} AS "revenue",
      ${money(Prisma.sql`AVG(ord."totalAmount")`)} AS "averageOrderValue"`;

    const groups =
      groupBy === 'location'
        ? Prisma.sql`WITH ${ord}
            SELECT l."id"::text AS "id", l."code" AS "code", l."name" AS "name", ${metrics}
            FROM ord JOIN "Location" l ON l."id" = ord."locationId" GROUP BY l."id", l."code", l."name"`
        : Prisma.sql`WITH ${ord}
            SELECT to_char(ord."fulfilledAt", 'YYYY-MM-DD') AS "day", ${metrics}
            FROM ord GROUP BY to_char(ord."fulfilledAt", 'YYYY-MM-DD')`;
    const order = groupBy === 'location' ? Prisma.sql`"code" ASC, "id" ASC` : Prisma.sql`"day" ASC`;

    const [paged, totals, cancelledRows, top] = await Promise.all([
      runPaged<SalesGroupRow>(groups, order, skip, take),
      prisma.$queryRaw<SalesTotals[]>(Prisma.sql`WITH ${ord} SELECT ${metrics} FROM ord`),
      prisma.$queryRaw<{ count: number }[]>(
        Prisma.sql`SELECT COUNT(*)::int AS "count" FROM "SalesOrder" o WHERE ${and(cancelled)}`,
      ),
      prisma.$queryRaw<TopProductRow[]>(Prisma.sql`
        SELECT p."id"::text AS "productId", p."sku" AS "sku", p."name" AS "name",
               SUM(soi."quantity")::int AS "quantity", ROUND(SUM(soi."lineTotal"), 2)::text AS "revenue"
        FROM "SalesOrderItem" soi
        JOIN "SalesOrder" o ON o."id" = soi."salesOrderId"
        JOIN "Product" p ON p."id" = soi."productId"
        WHERE ${and(fulfilled)}
        GROUP BY p."id", p."sku", p."name"
        ORDER BY "quantity" DESC, p."sku" ASC
        LIMIT 10`),
    ]);
    return {
      ...paged,
      totals: totals[0] ?? { orderCount: 0, itemsSold: 0, revenue: '0.00', averageOrderValue: '0.00' },
      cancelledCount: cancelledRows[0]?.count ?? 0,
      topProducts: top,
    };
  },

  // ---------------------------------------------------------------- product movement

  async productMovement(
    f: {
      productId: string;
      locationId?: string | undefined;
      from?: Date | undefined;
      to?: Date | undefined;
      type?: string | undefined;
    },
    skip: number,
    take: number,
  ) {
    const lo = f.from ? Prisma.sql`AND t."createdAt" >= ${f.from.toISOString()}::timestamp` : NOTHING;
    const hi = f.to ? Prisma.sql`AND t."createdAt" <= ${f.to.toISOString()}::timestamp` : NOTHING;
    const pid = f.productId;
    const forLocation = Prisma.sql`t."productId" = ${pid}::uuid AND t."locationId" = l."id"`;

    const opening = f.from
      ? Prisma.sql`COALESCE((SELECT t."balanceAfter" FROM "InventoryTransaction" t WHERE ${forLocation} AND t."createdAt" < ${f.from.toISOString()}::timestamp ORDER BY t."seq" DESC LIMIT 1), 0)::int`
      : Prisma.sql`0`;
    const locationFilter = f.locationId ? Prisma.sql`AND t2."locationId" = ${f.locationId}::uuid` : NOTHING;
    const upTo = f.to ? Prisma.sql`AND t2."createdAt" <= ${f.to.toISOString()}::timestamp` : NOTHING;

    // Opening/inbound/outbound/closing deliberately ignore the "type" filter so they always reconcile.
    const locations = await prisma.$queryRaw<MovementLocationRow[]>(Prisma.sql`
      SELECT l."id"::text AS "locationId", l."code" AS "code", l."name" AS "name",
        ${opening} AS "openingBalance",
        COALESCE((SELECT SUM(t."quantityChange") FROM "InventoryTransaction" t WHERE ${forLocation} AND t."quantityChange" > 0 ${lo} ${hi}), 0)::int AS "inbound",
        COALESCE((SELECT -SUM(t."quantityChange") FROM "InventoryTransaction" t WHERE ${forLocation} AND t."quantityChange" < 0 ${lo} ${hi}), 0)::int AS "outbound",
        COALESCE((SELECT t."balanceAfter" FROM "InventoryTransaction" t WHERE ${forLocation} ${hi} ORDER BY t."seq" DESC LIMIT 1), 0)::int AS "closingBalance"
      FROM "Location" l
      WHERE l."id" IN (
        SELECT t2."locationId" FROM "InventoryTransaction" t2 WHERE t2."productId" = ${pid}::uuid ${locationFilter} ${upTo}
      )
      ORDER BY l."code" ASC, l."id" ASC`);

    const listConditions: Prisma.Sql[] = [Prisma.sql`t."productId" = ${pid}::uuid`];
    if (f.locationId) listConditions.push(Prisma.sql`t."locationId" = ${f.locationId}::uuid`);
    if (f.from) listConditions.push(Prisma.sql`t."createdAt" >= ${f.from.toISOString()}::timestamp`);
    if (f.to) listConditions.push(Prisma.sql`t."createdAt" <= ${f.to.toISOString()}::timestamp`);
    if (f.type) listConditions.push(Prisma.sql`t."type" = ${f.type}::"InventoryTransactionType"`);
    const where = and(listConditions);

    const [byType, transactions, counts] = await Promise.all([
      prisma.$queryRaw<MovementTypeRow[]>(Prisma.sql`
        SELECT t."type"::text AS "type", COUNT(*)::int AS "count",
               COALESCE(SUM(t."quantityChange"), 0)::int AS "quantityChange",
               COALESCE(SUM(t."reservedChange"), 0)::int AS "reservedChange"
        FROM "InventoryTransaction" t WHERE ${where} GROUP BY t."type" ORDER BY t."type"::text ASC`),
      prisma.$queryRaw<MovementTransactionRow[]>(Prisma.sql`
        SELECT t."id"::text AS "id", t."locationId"::text AS "locationId", l."code" AS "locationCode", t."type"::text AS "type",
               t."quantityChange" AS "quantityChange", t."reservedChange" AS "reservedChange",
               t."balanceAfter" AS "balanceAfter", t."reservedAfter" AS "reservedAfter",
               t."referenceType" AS "referenceType", t."referenceId" AS "referenceId", t."reason" AS "reason", t."createdAt" AS "createdAt"
        FROM "InventoryTransaction" t JOIN "Location" l ON l."id" = t."locationId"
        WHERE ${where} ORDER BY t."seq" DESC LIMIT ${take} OFFSET ${skip}`),
      prisma.$queryRaw<{ count: number }[]>(
        Prisma.sql`SELECT COUNT(*)::int AS "count" FROM "InventoryTransaction" t WHERE ${where}`,
      ),
    ]);
    return { locations, byType, transactions, total: counts[0]?.count ?? 0 };
  },

  // ---------------------------------------------------------------- purchases

  async purchases(
    f: {
      from?: Date | undefined;
      to?: Date | undefined;
      supplierId?: string | undefined;
      status?: string | undefined;
    },
    groupBy: 'supplier' | 'month',
    skip: number,
    take: number,
  ) {
    const conditions: Prisma.Sql[] = [];
    if (f.from) conditions.push(Prisma.sql`po."orderDate" >= ${f.from.toISOString()}::timestamp`);
    if (f.to) conditions.push(Prisma.sql`po."orderDate" <= ${f.to.toISOString()}::timestamp`);
    if (f.supplierId) conditions.push(Prisma.sql`po."supplierId" = ${f.supplierId}::uuid`);
    if (f.status) conditions.push(Prisma.sql`po."status" = ${f.status}::"PurchaseOrderStatus"`);

    const source = Prisma.sql`
      FROM "PurchaseOrder" po
      LEFT JOIN "PurchaseOrderItem" poi ON poi."purchaseOrderId" = po."id"
      ${groupBy === 'supplier' ? Prisma.sql`JOIN "Supplier" s ON s."id" = po."supplierId"` : NOTHING}
      WHERE ${and(conditions)}`;
    const live = Prisma.sql`po."status" <> 'CANCELLED'`;
    // Cancelled POs are excluded from every quantity and value, and only counted in cancelledCount.
    const metrics = Prisma.sql`
      COUNT(DISTINCT po."id") FILTER (WHERE ${live})::int AS "poCount",
      COUNT(DISTINCT po."id") FILTER (WHERE po."status" = 'CANCELLED')::int AS "cancelledCount",
      COALESCE(SUM(poi."quantityOrdered") FILTER (WHERE ${live}), 0)::int AS "orderedQuantity",
      COALESCE(SUM(poi."quantityReceived") FILTER (WHERE ${live}), 0)::int AS "receivedQuantity",
      COALESCE(SUM(poi."quantityOrdered" - poi."quantityReceived") FILTER (WHERE ${live}), 0)::int AS "outstandingQuantity",
      ${money(Prisma.sql`SUM(poi."quantityOrdered" * poi."unitCost") FILTER (WHERE ${live})`)} AS "orderedValue",
      ${money(Prisma.sql`SUM(poi."quantityReceived" * poi."unitCost") FILTER (WHERE ${live})`)} AS "receivedValue"`;

    const groups =
      groupBy === 'supplier'
        ? Prisma.sql`SELECT s."id"::text AS "id", s."code" AS "code", s."name" AS "name", ${metrics} ${source} GROUP BY s."id", s."code", s."name"`
        : Prisma.sql`SELECT to_char(po."orderDate", 'YYYY-MM') AS "month", ${metrics} ${source} GROUP BY to_char(po."orderDate", 'YYYY-MM')`;
    const order = groupBy === 'supplier' ? Prisma.sql`"name" ASC, "id" ASC` : Prisma.sql`"month" ASC`;

    const [paged, totals] = await Promise.all([
      runPaged<PurchaseGroupRow>(groups, order, skip, take),
      prisma.$queryRaw<PurchaseTotals[]>(Prisma.sql`SELECT ${metrics} ${source}`),
    ]);
    return {
      ...paged,
      totals: totals[0] ?? {
        poCount: 0,
        cancelledCount: 0,
        orderedQuantity: 0,
        receivedQuantity: 0,
        outstandingQuantity: 0,
        orderedValue: '0.00',
        receivedValue: '0.00',
      },
    };
  },
};

export interface LowStockRow {
  locationId: string;
  locationCode: string;
  productId: string;
  sku: string;
  name: string;
  onHand: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  shortfall: number;
}
export interface ValuationTotals {
  onHandUnits: number;
  costValue: string;
  retailValue: string;
  potentialMargin: string;
}
export interface ValuationRow extends ValuationTotals {
  id: string;
  code: string;
  name: string;
}
export interface SalesTotals {
  orderCount: number;
  itemsSold: number;
  revenue: string;
  averageOrderValue: string;
}
export type SalesGroupRow = SalesTotals & { id?: string; code?: string; name?: string; day?: string };
export interface TopProductRow {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  revenue: string;
}
export interface MovementLocationRow {
  locationId: string;
  code: string;
  name: string;
  openingBalance: number;
  inbound: number;
  outbound: number;
  closingBalance: number;
}
export interface MovementTypeRow {
  type: string;
  count: number;
  quantityChange: number;
  reservedChange: number;
}
export interface MovementTransactionRow {
  id: string;
  locationId: string;
  locationCode: string;
  type: string;
  quantityChange: number;
  reservedChange: number;
  balanceAfter: number;
  reservedAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  createdAt: Date;
}
export interface PurchaseTotals {
  poCount: number;
  cancelledCount: number;
  orderedQuantity: number;
  receivedQuantity: number;
  outstandingQuantity: number;
  orderedValue: string;
  receivedValue: string;
}
export type PurchaseGroupRow = PurchaseTotals & { id?: string; code?: string; name?: string; month?: string };
