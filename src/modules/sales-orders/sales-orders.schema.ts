import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

export const createSalesOrderSchema = z.object({
  customerId: z.uuid().optional(),
  locationId: z.uuid(),
  notes: z.string().trim().max(1000).optional(),
  items: z
    .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(10_000) }))
    .min(1)
    .max(100)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate products are not allowed'),
});

// strict(): the client can never send an amount; it is always the order total.
export const paySalesOrderSchema = z
  .object({
    method: z.enum(['CASH', 'CARD', 'UPI']),
    simulateFailure: z.boolean().optional(),
  })
  .strict();

export const cancelSalesOrderSchema = z.object({ reason: z.string().trim().min(1).max(500).optional() });

export const listSalesOrdersQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['PENDING', 'CONFIRMED', 'FULFILLED', 'CANCELLED']).optional(),
  paymentStatus: z.enum(['UNPAID', 'PAID', 'FAILED', 'REFUNDED']).optional(),
  customerId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().min(1).optional(),
});

export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;
export type PaySalesOrderInput = z.infer<typeof paySalesOrderSchema>;
export type CancelSalesOrderInput = z.infer<typeof cancelSalesOrderSchema>;
export type ListSalesOrdersQuery = z.infer<typeof listSalesOrdersQuerySchema>;
