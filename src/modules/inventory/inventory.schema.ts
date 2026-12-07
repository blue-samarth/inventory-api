import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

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
  reason: z.string().trim().min(1).max(500),
});

export const availabilityQuerySchema = z.object({
  productId: z.uuid().optional(),
  locationId: z.uuid().optional(),
});

export const historyQuerySchema = paginationQuerySchema.extend({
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
