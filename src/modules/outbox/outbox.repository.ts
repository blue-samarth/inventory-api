import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../../shared/utils/transaction';

export interface PendingEvent {
  id: string;
  type: string;
  payload: Prisma.JsonValue;
  attempts: number;
}

export const outboxRepository = {
  /** Idempotent on dedupeKey: re-enqueueing the same logical event is a no-op. */
  async enqueue(tx: Tx, type: string, payload: Prisma.InputJsonValue, dedupeKey?: string): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "OutboxEvent" ("id", "type", "payload", "dedupeKey")
      VALUES (gen_random_uuid(), ${type}, ${JSON.stringify(payload)}::jsonb, ${dedupeKey ?? null})
      ON CONFLICT ("dedupeKey") DO NOTHING`);
  },

  /** Claims due events; FOR UPDATE SKIP LOCKED lets several workers run without delivering the same event twice. */
  claimDue(tx: Tx, limit: number): Promise<PendingEvent[]> {
    return tx.$queryRaw<PendingEvent[]>(Prisma.sql`
      SELECT "id", "type", "payload", "attempts" FROM "OutboxEvent"
      WHERE "status" = 'PENDING' AND "nextAttemptAt" <= now()
      ORDER BY "seq" ASC LIMIT ${limit}
      FOR UPDATE SKIP LOCKED`);
  },

  markDelivered(tx: Tx, id: string) {
    return tx.outboxEvent.update({ where: { id }, data: { status: 'DELIVERED', deliveredAt: new Date(), lastError: null } });
  },

  markRetry(tx: Tx, id: string, attempts: number, nextAttemptAt: Date, lastError: string, dead: boolean) {
    return tx.outboxEvent.update({
      where: { id },
      data: { attempts, nextAttemptAt, lastError: lastError.slice(0, 500), status: dead ? 'FAILED' : 'PENDING' },
    });
  },

  countByStatus(status: 'PENDING' | 'FAILED') {
    return prisma.outboxEvent.count({ where: { status } });
  },
};
