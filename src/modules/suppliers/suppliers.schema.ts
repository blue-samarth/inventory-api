import { z } from 'zod';
import { booleanQuerySchema, paginationQuerySchema } from '../../shared/schemas/common';

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2)
  .max(20)
  .regex(/^[A-Z0-9_-]+$/, 'Only A-Z, 0-9, "-" and "_" are allowed');

const name = z.string().trim().min(1).max(150);
const contactName = z.string().trim().min(1).max(100);
const email = z.email().max(200);
const phone = z.string().trim().min(3).max(30);
const address = z.string().trim().min(1).max(300);
const city = z.string().trim().min(1).max(100);

export const createSupplierSchema = z.object({
  code: codeSchema,
  name,
  contactName: contactName.optional(),
  email: email.optional(),
  phone: phone.optional(),
  address: address.optional(),
  city: city.optional(),
});

// strict(): `code` is immutable, so sending it (or any unknown key) returns 400.
export const updateSupplierSchema = z
  .object({
    name,
    contactName: contactName.nullable(),
    email: email.nullable(),
    phone: phone.nullable(),
    address: address.nullable(),
    city: city.nullable(),
    isActive: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const listSuppliersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  isActive: booleanQuerySchema.optional(),
});

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;
