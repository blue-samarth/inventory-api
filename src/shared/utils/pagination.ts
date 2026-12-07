import type { PaginationQuery } from '../schemas/common';

export interface PaginatedResult<T> {
  items: T[];
  total: number;
}

export function toSkipTake({ page, limit }: PaginationQuery): { skip: number; take: number } {
  return { skip: (page - 1) * limit, take: limit };
}

export function paginatedBody<T>(result: PaginatedResult<T>, { page, limit }: PaginationQuery) {
  return { success: true as const, data: result.items, meta: { page, limit, total: result.total } };
}
