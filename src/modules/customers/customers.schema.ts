import { z } from 'zod';
import { booleanQuerySchema, paginationQuerySchema } from '../../shared/schemas/common';

const name = z.string().trim().min(1).max(150);
const email = z.email().max(200);
const phone = z.string().trim().min(3).max(30);
const address = z.string().trim().min(1).max(300);
const city = z.string().trim().min(1).max(100);

export const createCustomerSchema = z.object({
  name,
  email: email.optional(),
  phone: phone.optional(),
  address: address.optional(),
  city: city.optional(),
});

export const updateCustomerSchema = z
  .object({
    name,
    email: email.nullable(),
    phone: phone.nullable(),
    address: address.nullable(),
    city: city.nullable(),
    isActive: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const listCustomersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().min(1).optional(),
  isActive: booleanQuerySchema.optional(),
});

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
