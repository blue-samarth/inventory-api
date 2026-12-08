import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

export const createSalesReturnSchema = z.object({
  notes: z.string().trim().max(1000).optional(),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        quantity: z.number().int().min(1).max(10_000),
        /** true: back on the shelf (stock increases); false: written off (refund only, no stock change). */
        restock: z.boolean(),
        reason: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(100)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate products are not allowed'),
});

export const listSalesReturnsQuerySchema = paginationQuerySchema;
export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;
export type ListSalesReturnsQuery = z.infer<typeof listSalesReturnsQuerySchema>;
