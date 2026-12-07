import { z } from 'zod';
import { booleanQuerySchema, moneySchema, paginationQuerySchema } from '../../shared/schemas/common';

const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(3)
  .max(50)
  .regex(/^[A-Z0-9_-]+$/, 'Only A-Z, 0-9, "-" and "_" are allowed');

const productFields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000),
  categoryId: z.uuid(),
  brandId: z.uuid(),
  unitPrice: moneySchema,
  costPrice: moneySchema,
  reorderLevel: z.number().int().min(0),
  unit: z.string().trim().min(1).max(20),
  isActive: z.boolean(),
};

export const createProductSchema = z.object({
  sku: skuSchema,
  name: productFields.name,
  description: productFields.description.optional(),
  categoryId: productFields.categoryId,
  brandId: productFields.brandId,
  unitPrice: productFields.unitPrice,
  costPrice: productFields.costPrice,
  reorderLevel: productFields.reorderLevel.optional(),
  unit: productFields.unit.optional(),
});

// strict(): sending `sku` (immutable) or any unknown key is rejected with 400.
export const updateProductSchema = z
  .object({
    name: productFields.name,
    description: productFields.description.nullable(),
    categoryId: productFields.categoryId,
    brandId: productFields.brandId,
    unitPrice: productFields.unitPrice,
    costPrice: productFields.costPrice,
    reorderLevel: productFields.reorderLevel,
    unit: productFields.unit,
    isActive: productFields.isActive,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const listProductsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  categoryId: z.uuid().optional(),
  brandId: z.uuid().optional(),
  isActive: booleanQuerySchema.optional(),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
