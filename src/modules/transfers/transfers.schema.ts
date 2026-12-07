import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/schemas/common';

const quantity = z.number().int().min(1).max(1_000_000);
const count = z.number().int().min(0).max(1_000_000);

const uniqueProducts = (items: { productId: string }[]): boolean =>
  new Set(items.map((i) => i.productId)).size === items.length;

export const createTransferSchema = z
  .object({
    sourceLocationId: z.uuid(),
    destinationLocationId: z.uuid(),
    notes: z.string().trim().max(1000).optional(),
    items: z
      .array(z.object({ productId: z.uuid(), quantity }))
      .min(1)
      .max(200)
      .refine(uniqueProducts, 'Duplicate products are not allowed'),
  })
  .refine((v) => v.sourceLocationId !== v.destinationLocationId, {
    message: 'Source and destination must differ',
    path: ['destinationLocationId'],
  });

export const rejectTransferSchema = z.object({ reason: z.string().trim().min(1).max(500) });
export const cancelTransferSchema = z.object({ reason: z.string().trim().min(1).max(500).optional() });

export const receiveTransferSchema = z.object({
  items: z
    .array(
      z
        .object({
          productId: z.uuid(),
          quantityReceived: count,
          quantityDamaged: count.default(0),
          quantityMissing: count.default(0),
        })
        .refine((l) => l.quantityReceived + l.quantityDamaged + l.quantityMissing > 0, 'At least one quantity must be positive'),
    )
    .min(1)
    .max(200)
    .refine(uniqueProducts, 'Duplicate products are not allowed'),
});

export const listTransfersQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(['DRAFT', 'APPROVED', 'REJECTED', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'])
    .optional(),
  sourceLocationId: z.uuid().optional(),
  destinationLocationId: z.uuid().optional(),
  productId: z.uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export type RejectTransferInput = z.infer<typeof rejectTransferSchema>;
export type CancelTransferInput = z.infer<typeof cancelTransferSchema>;
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;
export type ListTransfersQuery = z.infer<typeof listTransfersQuerySchema>;
