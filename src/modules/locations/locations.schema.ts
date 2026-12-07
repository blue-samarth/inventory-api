import { z } from 'zod';
import { booleanQuerySchema, paginationQuerySchema } from '../../shared/schemas/common';

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2)
  .max(20)
  .regex(/^[A-Z0-9_-]+$/, 'Only A-Z, 0-9, "-" and "_" are allowed');

const locationTypeSchema = z.enum(['STORE', 'WAREHOUSE']);

export const createLocationSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1).max(100),
  type: locationTypeSchema,
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().max(100).optional(),
});

// strict(): sending `type` (immutable) or any unknown key is rejected with 400.
export const updateLocationSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(100),
    address: z.string().trim().max(300).nullable(),
    city: z.string().trim().max(100).nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const listLocationsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  type: locationTypeSchema.optional(),
  isActive: booleanQuerySchema.optional(),
});

export const listLocationInventoryQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  lowStockOnly: booleanQuerySchema.optional(),
});

export type ListLocationInventoryQuery = z.infer<typeof listLocationInventoryQuerySchema>;
export type CreateLocationInput = z.infer<typeof createLocationSchema>;
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;
export type ListLocationsQuery = z.infer<typeof listLocationsQuerySchema>;
