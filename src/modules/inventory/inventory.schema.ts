import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from '../../shared/schemas/common';

export const MAX_QUANTITY = 1_000_000;

export const transactionTypes = [
  'RECEIPT',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'SALE',
  'RESERVE',
  'RELEASE',
] as const;

const quantity = z.number().int().min(1).max(MAX_QUANTITY);

export const receiveSchema = z.object({
  productId: z.uuid(),
  locationId: z.uuid(),
  quantity,
  /** An alternative unit defined for the product (e.g. BOX). Omit for the base unit. */
  unit: z.string().trim().toUpperCase().min(1).max(20).optional(),
  /** Cost per `unit` (per base unit when `unit` is omitted). Defaults to the current average cost. */
  unitCost: moneySchema.optional(),
  reason: z.string().trim().min(1).max(500).optional(),
  referenceId: z.string().trim().min(1).max(100).optional(),
});

export const adjustSchema = z.object({
  productId: z.uuid(),
  locationId: z.uuid(),
  quantityChange: z
    .number()
    .int()
    .refine((n) => n !== 0, 'Must be non-zero')
    .refine((n) => Math.abs(n) <= MAX_QUANTITY, `Must be within ±${MAX_QUANTITY}`),
  unit: z.string().trim().toUpperCase().min(1).max(20).optional(),
  /** Only for increases: cost per `unit` of the units found. Decreases leave at the average cost. */
  unitCost: moneySchema.optional(),
  reason: z.string().trim().min(1).max(500),
}).refine((v) => v.unitCost === undefined || v.quantityChange > 0, { message: 'unitCost is only allowed for increases', path: ['unitCost'] });

export const availabilityQuerySchema = z.object({
  productId: z.uuid().optional(),
  locationId: z.uuid().optional(),
});

export const reconciliationQuerySchema = paginationQuerySchema.extend({
  productId: z.uuid().optional(),
  locationId: z.uuid().optional(),
});

export const historyQuerySchema = paginationQuerySchema.extend({
  /** Keyset pagination: pass the previous response's meta.nextCursor. Omit `page`; no total is computed. */
  cursor: z.string().min(1).max(100).optional(),
  mode: z.enum(['offset', 'cursor']).default('offset'),
  productId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  type: z.enum(transactionTypes).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type ReceiveInput = z.infer<typeof receiveSchema>;
export type AdjustInput = z.infer<typeof adjustSchema>;
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;

export type ReconciliationQueryInput = z.infer<typeof reconciliationQuerySchema>;
