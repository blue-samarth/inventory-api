import { z } from 'zod';
import { booleanQuerySchema, moneySchema, paginationQuerySchema } from '../../shared/schemas/common';

const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(3)
  .max(50)
  .regex(/^[A-Z0-9_-]+$/, 'Only A-Z, 0-9, "-" and "_" are allowed');

export const barcodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{4,64}$/, '4-64 characters: letters, digits, ".", "_" and "-"');

/** Free-form variant options such as { size: "M", colour: "Black" }. */
const variantAttributesSchema = z
  .record(z.string().trim().min(1).max(50), z.union([z.string().trim().max(100), z.number()]))
  .refine((v) => Object.keys(v).length <= 20, 'At most 20 attributes');

export const unitSchema = z.string().trim().toUpperCase().min(1).max(20);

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
  barcode: barcodeSchema.optional(),
  /** Makes this product a variant of `parentId` (one level only). Each variant keeps its own SKU, barcode and stock. */
  parentId: z.uuid().optional(),
  variantAttributes: variantAttributesSchema.optional(),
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
    barcode: barcodeSchema.nullable(),
    variantAttributes: variantAttributesSchema.nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const listProductsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  categoryId: z.uuid().optional(),
  brandId: z.uuid().optional(),
  isActive: booleanQuerySchema.optional(),
  parentId: z.uuid().optional(),
  barcode: barcodeSchema.optional(),
});

export const createUomSchema = z.object({
  unit: unitSchema,
  /** How many base units one of this unit contains, e.g. a BOX of 12 PCS has factor 12. */
  factor: z.number().int().min(2).max(1_000_000),
});

export const uomParamSchema = z.object({ id: z.uuid(), unit: unitSchema });

export const convertQuerySchema = z.object({
  quantity: z.coerce.number().positive().max(1_000_000_000),
  from: unitSchema,
  to: unitSchema,
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type CreateUomInput = z.infer<typeof createUomSchema>;
export type ConvertQuery = z.infer<typeof convertQuerySchema>;
