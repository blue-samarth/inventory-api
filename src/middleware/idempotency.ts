import { createHash } from 'node:crypto';
import type { RequestHandler, Response } from 'express';
import { prisma } from '../config/prisma';
import { Prisma } from '../generated/prisma/client';
import { logger } from '../config/logger';
import { metrics } from '../observability/metrics';
import { AppError, ConflictError, ValidationError } from '../shared/errors/AppError';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
const KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,255}$/;
/** An IN_PROGRESS claim older than this is assumed to belong to a crashed process and may be taken over. */
const STALE_AFTER_SECONDS = 120;

export const hashBody = (body: unknown): string =>
  createHash('sha256').update(JSON.stringify(body ?? {})).digest('hex');

async function claim(scope: string, key: string, requestHash: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    INSERT INTO "IdempotencyKey" ("id", "key", "scope", "requestHash")
    VALUES (gen_random_uuid(), ${key}, ${scope}, ${requestHash})
    ON CONFLICT ("scope", "key") DO UPDATE
      SET "createdAt" = now()
      WHERE "IdempotencyKey"."state" = 'IN_PROGRESS'
        AND "IdempotencyKey"."requestHash" = EXCLUDED."requestHash"
        AND "IdempotencyKey"."createdAt" < now() - make_interval(secs => ${STALE_AFTER_SECONDS})
    RETURNING "id"`);
  return rows.length === 1;
}

function replayHeaderSet(res: Response): void {
  res.setHeader('Idempotent-Replayed', 'true');
}

/**
 * Makes POST requests safe to retry. A client sends `Idempotency-Key: <unique value>`; the first request with that key
 * runs normally and its 2xx response is stored. A retry with the same key and body returns the stored response without
 * running the operation again. Same key with a different body is 422. A retry while the first is still running is 409.
 * Failed requests release the key, since they changed nothing. Requests without the header are not deduplicated.
 */
export const idempotency: RequestHandler = (req, res, next) => {
  const header = req.headers[IDEMPOTENCY_HEADER];
  if (req.method !== 'POST' || header === undefined) {
    next();
    return;
  }
  const key = Array.isArray(header) ? header[0] : header;
  if (!key || !KEY_PATTERN.test(key)) {
    next(new ValidationError('Invalid Idempotency-Key', [{ location: 'headers', field: 'Idempotency-Key', message: 'Use 1-255 characters: letters, digits, _ . : -' }]));
    return;
  }
  const scope = `${req.method} ${req.originalUrl.split('?')[0]}`;
  const requestHash = hashBody(req.body);

  void (async () => {
    if (!(await claim(scope, key, requestHash))) {
      const existing = await prisma.idempotencyKey.findUnique({ where: { scope_key: { scope, key } } });
      if (!existing) return next(new ConflictError('Idempotency key was just released, retry', undefined, 'IDEMPOTENCY_IN_PROGRESS'));
      if (existing.requestHash !== requestHash) {
        return next(new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was already used with a different request body'));
      }
      if (existing.state === 'COMPLETED' && existing.responseStatus !== null) {
        metrics.idempotentReplays.inc();
        replayHeaderSet(res);
        res.status(existing.responseStatus).json(existing.responseBody);
        return;
      }
      return next(new ConflictError('A request with this Idempotency-Key is still being processed', undefined, 'IDEMPOTENCY_IN_PROGRESS'));
    }

    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      const status = res.statusCode;
      const timedOut = res.locals['timedOut'] === true;
      let settle: Promise<unknown>;
      if (status >= 200 && status < 300) {
        settle = prisma.idempotencyKey.updateMany({
          where: { scope, key, state: 'IN_PROGRESS' },
          data: { state: 'COMPLETED', responseStatus: status, responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue },
        });
      } else if (timedOut) {
        settle = Promise.resolve(); // the real outcome is still unknown: keep the claim so a retry cannot duplicate the work
      } else {
        settle = prisma.idempotencyKey.deleteMany({ where: { scope, key, state: 'IN_PROGRESS' } });
      }
      settle
        .catch((err: unknown) => logger.error({ err }, 'Failed to settle idempotency key'))
        .finally(() => {
          if (!res.headersSent) originalJson(body);
        });
      return res;
    };
    next();
  })().catch(next);
};
