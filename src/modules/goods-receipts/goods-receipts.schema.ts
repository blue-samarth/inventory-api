import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

const receiptItemSchema = z.object({
  purchaseOrderItemId: z.uuid(),
  quantity: z.number().int().min(1).max(1_000_000),
});

export const createReceiptSchema = z.object({
  notes: z.string().trim().max(1000).optional(),
  items: z
    .array(receiptItemSchema)
    .min(1)
    .max(200)
    .refine(
      (items) => new Set(items.map((i) => i.purchaseOrderItemId)).size === items.length,
      'Duplicate purchase order items are not allowed',
    ),
});

export const listReceiptsQuerySchema = paginationQuerySchema;

export type CreateReceiptInput = z.infer<typeof createReceiptSchema>;
export type ListReceiptsQuery = z.infer<typeof listReceiptsQuerySchema>;
