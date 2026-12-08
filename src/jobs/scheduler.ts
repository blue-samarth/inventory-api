import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import { Prisma } from '../generated/prisma/client';
import { reconciliationService } from '../modules/inventory/reconciliation.service';
import { outboxService } from '../modules/outbox/outbox.service';
import { metrics } from '../observability/metrics';

export interface Job {
  name: string;
  everyMs: number;
  /** Jobs that must not run on two instances at once take a Postgres advisory lock. */
  lockId?: number;
  run: () => Promise<void>;
}

const IDEMPOTENCY_TTL_HOURS = 24;

export const jobs: Job[] = [
  {
    name: 'outbox-delivery',
    everyMs: 2_000,
    run: async () => {
      if (outboxService.isEnabled()) await outboxService.processBatch();
    },
  },
  {
    name: 'idempotency-purge',
    everyMs: 60 * 60_000,
    run: async () => {
      await prisma.$executeRaw(Prisma.sql`DELETE FROM "IdempotencyKey" WHERE "createdAt" < now() - make_interval(hours => ${IDEMPOTENCY_TTL_HOURS})`);
    },
  },
  {
    name: 'inventory-reconciliation',
    everyMs: 6 * 60 * 60_000,
    lockId: 7_341_001,
    run: async () => {
      await reconciliationService.scanAll();
    },
  },
];

/**
 * Coarse single-runner lock: a transaction-level advisory lock held by one pooled connection for the job's duration.
 * (Session-level locks are unsafe with a connection pool, because unlock may reach a different connection.)
 */
async function withAdvisoryLock(lockId: number, fn: () => Promise<void>): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>(Prisma.sql`SELECT pg_try_advisory_xact_lock(${lockId}) AS locked`);
      if (lock?.locked) await fn();
    },
    { timeout: 30 * 60_000, maxWait: 5_000 },
  );
}

async function runJob(job: Job): Promise<void> {
  try {
    if (job.lockId !== undefined) await withAdvisoryLock(job.lockId, job.run);
    else await job.run();
    metrics.jobRuns.inc({ job: job.name, result: 'ok' });
  } catch (err) {
    metrics.jobRuns.inc({ job: job.name, result: 'error' });
    logger.error({ err, job: job.name }, 'Background job failed');
  }
}

/** Starts the in-process scheduler. Each job never overlaps with itself. Returns a function that stops it. */
export function startJobs(list: Job[] = jobs): () => void {
  const running = new Set<string>();
  const timers = list.map((job) => {
    const timer = setInterval(() => {
      if (running.has(job.name)) return;
      running.add(job.name);
      void runJob(job).finally(() => running.delete(job.name));
    }, job.everyMs);
    timer.unref();
    return timer;
  });
  logger.info({ jobs: list.map((j) => j.name) }, 'Background jobs started');
  return () => timers.forEach(clearInterval);
}
