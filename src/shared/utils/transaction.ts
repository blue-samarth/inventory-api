import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';

export type Tx = Prisma.TransactionClient;

const MAX_ATTEMPTS = 3;

/** Deadlocks and serialization failures are safe to retry: the whole callback ran in one rolled-back transaction. */
export function isRetryableTransactionError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') return true;
  const text = err instanceof Error ? `${err.message} ${String((err as { code?: unknown }).code ?? '')}` : '';
  return /deadlock detected|could not serialize access|40P01|40001/i.test(text);
}

export async function runInTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 15_000,
        timeout: 15_000,
      });
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !isRetryableTransactionError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt + Math.floor(Math.random() * 30)));
    }
  }
}
