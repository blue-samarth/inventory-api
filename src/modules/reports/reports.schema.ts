import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

const DAY_MS = 86_400_000;
export const MAX_RANGE_DAYS = 366;

/** Date-only values are inclusive: "from" starts at 00:00:00.000Z, "to" ends at 23:59:59.999Z. */
function parseBoundary(value: string, end: boolean): Date | null {
  const v = value.trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const date = new Date(dateOnly ? `${v}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : v);
  if (Number.isNaN(date.getTime())) return null;
  // JavaScript rolls impossible calendar dates over (2026-02-30 -> 2026-03-02); reject them instead.
  if (dateOnly && date.toISOString().slice(0, 10) !== v) return null;
  return date;
}

const boundary = (end: boolean) =>
  z.string().transform((value, ctx) => {
    const date = parseBoundary(value, end);
    if (!date) {
      ctx.addIssue({ code: 'custom', message: 'Must be an ISO date (YYYY-MM-DD or full ISO timestamp)' });
      return z.NEVER;
    }
    return date;
  });

const dates = { from: boundary(false).optional(), to: boundary(true).optional() };

function checkRange(v: { from?: Date | undefined; to?: Date | undefined }, ctx: z.RefinementCtx): void {
  if (!v.from || !v.to) return;
  if (v.from > v.to) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: '"to" must not be before "from"' });
  } else if (Math.ceil((v.to.getTime() - v.from.getTime()) / DAY_MS) > MAX_RANGE_DAYS) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: `Date range must not exceed ${MAX_RANGE_DAYS} days` });
  }
}

export const inventorySummaryQuerySchema = paginationQuerySchema.extend({
  groupBy: z.enum(['location', 'product', 'category']).default('location'),
  locationId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  brandId: z.uuid().optional(),
});

export const lowStockQuerySchema = paginationQuerySchema.extend({
  locationId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  brandId: z.uuid().optional(),
});

export const stockValuationQuerySchema = paginationQuerySchema.extend({
  locationId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  /** current-cost: on hand x the product's cost price. weighted-average: on hand x the ledger-derived average cost. */
  method: z.enum(['current-cost', 'weighted-average']).default('current-cost'),
});

export const inTransitQuerySchema = paginationQuerySchema.extend({
  sourceLocationId: z.uuid().optional(),
  destinationLocationId: z.uuid().optional(),
  productId: z.uuid().optional(),
});

export const salesSummaryQuerySchema = paginationQuerySchema
  .extend({
    ...dates,
    locationId: z.uuid().optional(),
    groupBy: z.enum(['location', 'day']).default('location'),
  })
  .superRefine((v, ctx) => {
    checkRange(v, ctx);
    if (v.groupBy === 'day' && (!v.from || !v.to)) {
      ctx.addIssue({ code: 'custom', path: ['groupBy'], message: 'groupBy=day requires both "from" and "to"' });
    }
  });

export const productMovementQuerySchema = paginationQuerySchema
  .extend({
    productId: z.uuid(),
    locationId: z.uuid().optional(),
    ...dates,
    type: z
      .enum(['RECEIPT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_OUT', 'TRANSFER_IN', 'SALE', 'RESERVE', 'RELEASE'])
      .optional(),
  })
  .superRefine(checkRange);

export const purchasesQuerySchema = paginationQuerySchema
  .extend({
    ...dates,
    supplierId: z.uuid().optional(),
    status: z.enum(['DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED', 'CLOSED']).optional(),
    groupBy: z.enum(['supplier', 'month']).default('supplier'),
  })
  .superRefine(checkRange);

export type InventorySummaryQuery = z.infer<typeof inventorySummaryQuerySchema>;
export type LowStockQuery = z.infer<typeof lowStockQuerySchema>;
export type StockValuationQuery = z.infer<typeof stockValuationQuerySchema>;
export type InTransitQuery = z.infer<typeof inTransitQuerySchema>;
export type SalesSummaryQuery = z.infer<typeof salesSummaryQuerySchema>;
export type ProductMovementQuery = z.infer<typeof productMovementQuerySchema>;
export type PurchasesQuery = z.infer<typeof purchasesQuerySchema>;
