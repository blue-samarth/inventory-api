import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

export const createPurchaseReturnSchema = z.object({
  reason: z.string().trim().min(1).max(500),
  items: z
    .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(1_000_000) }))
    .min(1)
    .max(200)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate products are not allowed'),
});

export const listPurchaseReturnsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['DRAFT', 'SHIPPED', 'CREDITED', 'CANCELLED']).optional(),
});

export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;
export type ListPurchaseReturnsQuery = z.infer<typeof listPurchaseReturnsQuerySchema>;
