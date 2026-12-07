import { z } from 'zod';

export const idParamSchema = z.object({ id: z.uuid() });

export const booleanQuerySchema = z.enum(['true', 'false']).transform((v) => v === 'true');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const moneySchema = z
  .union([z.number(), z.string()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Must be a non-negative amount with up to 2 decimals'));

export interface PaginationQuery {
  page: number;
  limit: number;
}
