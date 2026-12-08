import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

export const createStockCountSchema = z.object({
  locationId: z.uuid(),
  /** Count only these products. Omit to count everything with a stock record at the location. */
  productIds: z
    .array(z.uuid())
    .min(1)
    .max(1000)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate products are not allowed')
    .optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const recordCountsSchema = z.object({
  items: z
    .array(z.object({ productId: z.uuid(), countedQuantity: z.number().int().min(0).max(1_000_000) }))
    .min(1)
    .max(1000)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate products are not allowed'),
});

export const listStockCountsQuerySchema = paginationQuerySchema.extend({
  locationId: z.uuid().optional(),
  status: z.enum(['OPEN', 'POSTED', 'CANCELLED']).optional(),
});

export type CreateStockCountInput = z.infer<typeof createStockCountSchema>;
export type RecordCountsInput = z.infer<typeof recordCountsSchema>;
export type ListStockCountsQuery = z.infer<typeof listStockCountsQuerySchema>;
