import { ValidationError } from '../errors/AppError';

/** Opaque keyset cursor wrapping a monotonically increasing sequence number. */
export function encodeCursor(seq: bigint | number | string): string {
  return Buffer.from(JSON.stringify({ s: String(seq) })).toString('base64url');
}

export function decodeCursor(cursor: string): bigint {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { s?: unknown };
    if (typeof parsed.s === 'string' && /^\d{1,18}$/.test(parsed.s)) return BigInt(parsed.s);
  } catch {
    // fall through
  }
  throw new ValidationError('Invalid cursor', [{ location: 'query', field: 'cursor', message: 'Malformed cursor' }]);
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** Fetch limit+1 rows ordered by seq desc; returns the page and the cursor of the next one. */
export function toCursorPage<T extends { seq: bigint }>(rows: T[], limit: number): CursorPage<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return { items, nextCursor: hasMore && last ? encodeCursor(last.seq) : null };
}

export function cursorBody<T>(page: CursorPage<T>, limit: number) {
  return { success: true as const, data: page.items, meta: { limit, nextCursor: page.nextCursor } };
}
