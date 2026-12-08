import { Prisma } from '../../generated/prisma/client';
import type { Tx } from './transaction';

export function formatDocumentNumber(prefix: string, year: number, value: number): string {
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`;
}

/** Gapless per-prefix, per-year sequence. One atomic statement; the row lock lives until the caller's transaction ends. */
export async function nextDocumentNumber(tx: Tx, prefix: string, now: Date = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const key = `${prefix}:${year}`;
  const rows = await tx.$queryRaw<{ lastValue: number }[]>(Prisma.sql`
    INSERT INTO "DocumentSequence" ("key", "lastValue") VALUES (${key}, 1)
    ON CONFLICT ("key") DO UPDATE SET "lastValue" = "DocumentSequence"."lastValue" + 1
    RETURNING "lastValue"::int AS "lastValue"`);
  const [row] = rows;
  if (!row) throw new Error('Document sequence returned no row');
  return formatDocumentNumber(prefix, year, row.lastValue);
}
