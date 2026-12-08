import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import type { Prisma } from '../../generated/prisma/client';
import { metrics } from '../../observability/metrics';
import { reconcilePair, type ReconciliationIssue } from './inventory.reconcile';

export interface ReconciliationQuery {
  productId?: string | undefined;
  locationId?: string | undefined;
  page: number;
  limit: number;
}

export interface PairResult {
  productId: string;
  locationId: string;
  issues: ReconciliationIssue[];
}

async function checkRows(rows: { productId: string; locationId: string; quantityOnHand: number; quantityReserved: number; averageCost: Prisma.Decimal }[]) {
  const mismatches: PairResult[] = [];
  for (const row of rows) {
    const ledger = await prisma.inventoryTransaction.findMany({
      where: { productId: row.productId, locationId: row.locationId },
      orderBy: { seq: 'asc' },
      select: { seq: true, quantityChange: true, reservedChange: true, balanceAfter: true, reservedAfter: true, unitCost: true },
    });
    const issues = reconcilePair(row, ledger);
    if (issues.length > 0) mismatches.push({ productId: row.productId, locationId: row.locationId, issues });
  }
  return mismatches;
}

export const reconciliationService = {
  /** Compares stored balances with a replay of the ledger, one page of inventory rows at a time. */
  async run(query: ReconciliationQuery) {
    const where: Prisma.InventoryWhereInput = {
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.locationId ? { locationId: query.locationId } : {}),
    };
    const [rows, total] = await prisma.$transaction([
      prisma.inventory.findMany({ where, orderBy: [{ productId: 'asc' }, { locationId: 'asc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.inventory.count({ where }),
    ]);
    const mismatches = await checkRows(rows);
    return { items: { checked: rows.length, mismatchCount: mismatches.length, ok: mismatches.length === 0, mismatches }, total };
  },

  /** Full scan used by the scheduled job. */
  async scanAll(batch = 200): Promise<PairResult[]> {
    const all: PairResult[] = [];
    let cursor: { productId: string; locationId: string } | undefined;
    for (;;) {
      const rows = await prisma.inventory.findMany({
        orderBy: [{ productId: 'asc' }, { locationId: 'asc' }],
        take: batch,
        ...(cursor ? { cursor: { productId_locationId: cursor }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;
      all.push(...(await checkRows(rows)));
      const last = rows[rows.length - 1]!;
      cursor = { productId: last.productId, locationId: last.locationId };
      if (rows.length < batch) break;
    }
    if (all.length > 0) {
      metrics.reconciliationMismatches.inc({}, all.length);
      logger.error({ mismatches: all.length, sample: all.slice(0, 5) }, 'Inventory reconciliation found rows out of balance');
    }
    return all;
  },
};
