import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from '../../shared/schemas/common';

export const MAX_ITEM_QUANTITY = 1_000_000;

const itemSchema = z.object({
  productId: z.uuid(),
  quantityOrdered: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
  unitCost: moneySchema.optional(),
});

const itemsSchema = z
  .array(itemSchema)
  .min(1)
  .max(200)
  .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate products are not allowed');

const notes = z.string().trim().max(1000);

export const createPurchaseOrderSchema = z.object({
  supplierId: z.uuid(),
  destinationLocationId: z.uuid(),
  expectedDate: z.coerce.date().optional(),
  notes: notes.optional(),
  items: itemsSchema,
});

export const updatePurchaseOrderSchema = z
  .object({
    supplierId: z.uuid(),
    destinationLocationId: z.uuid(),
    expectedDate: z.union([z.null(), z.coerce.date()]),
    notes: notes.nullable(),
    items: itemsSchema,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const cancelPurchaseOrderSchema = z.object({ reason: z.string().trim().min(1).max(500).optional() });

export const listPurchaseOrdersQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED', 'CLOSED']).optional(),
  supplierId: z.uuid().optional(),
  destinationLocationId: z.uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().min(1).optional(),
});

export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;
export type CancelPurchaseOrderInput = z.infer<typeof cancelPurchaseOrderSchema>;
export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersQuerySchema>;
