import { createHmac } from 'node:crypto';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import type { Prisma } from '../../generated/prisma/client';
import { metrics } from '../../observability/metrics';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { outboxRepository, type PendingEvent } from './outbox.repository';

export const MAX_ATTEMPTS = 8;
const BATCH = 20;

export const signPayload = (secret: string, body: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** Exponential backoff: 5s, 10s, 20s ... capped at 15 minutes. */
export const backoffMs = (attempts: number): number => Math.min(5_000 * 2 ** (attempts - 1), 15 * 60_000);

export type Deliver = (event: PendingEvent) => Promise<void>;

/** Events are only recorded when a webhook target is configured, so an unconfigured deployment never accumulates them. */
const isEnabled = (): boolean => Boolean(env.OUTBOX_WEBHOOK_URL);

/** HTTP delivery: signed JSON POST. Receivers deduplicate on the X-Event-Id header (delivery is at-least-once). */
async function deliverWebhook(event: PendingEvent): Promise<void> {
  const url = env.OUTBOX_WEBHOOK_URL;
  const secret = env.OUTBOX_WEBHOOK_SECRET;
  if (!url || !secret) throw new Error('Webhook target is not configured');
  const body = JSON.stringify({ id: event.id, type: event.type, data: event.payload });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-event-id': event.id, 'x-event-type': event.type, 'x-signature': signPayload(secret, body) },
    body,
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`Webhook responded ${res.status}`);
}

export const outboxService = {
  deliverWebhook,
  isEnabled,

  /**
   * Call inside the business transaction: the event commits or rolls back together with the change that caused it.
   * `dedupeKey` makes the enqueue idempotent, so a retried operation cannot emit the same event twice.
   */
  async emit(tx: Tx, type: string, payload: Prisma.InputJsonValue, dedupeKey?: string): Promise<void> {
    if (!isEnabled()) return;
    await outboxRepository.enqueue(tx, type, payload, dedupeKey);
  },

  /** Delivers one batch. The claim lock is held for the batch, so a crash leaves events PENDING for the next run. */
  async processBatch(deliver: Deliver = deliverWebhook): Promise<{ delivered: number; failed: number }> {
    return runInTransaction(async (tx) => {
      let delivered = 0;
      let failed = 0;
      for (const event of await outboxRepository.claimDue(tx, BATCH)) {
        try {
          await deliver(event);
          await outboxRepository.markDelivered(tx, event.id);
          metrics.outboxDeliveries.inc({ result: 'delivered' });
          delivered++;
        } catch (err) {
          const attempts = event.attempts + 1;
          const dead = attempts >= MAX_ATTEMPTS;
          await outboxRepository.markRetry(tx, event.id, attempts, new Date(Date.now() + backoffMs(attempts)), err instanceof Error ? err.message : String(err), dead);
          metrics.outboxDeliveries.inc({ result: dead ? 'dead' : 'retry' });
          if (dead) logger.error({ eventId: event.id, type: event.type }, 'Outbox event exhausted its retries');
          failed++;
        }
      }
      return { delivered, failed };
    });
  },
};
