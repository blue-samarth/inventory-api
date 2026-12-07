import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';

export type Tx = Prisma.TransactionClient;

export function runInTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    maxWait: 15_000,
    timeout: 15_000,
  });
}
