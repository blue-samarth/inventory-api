import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { renderMetrics } from '../../observability/metrics';
import { healthRepository } from '../health/health.repository';
import { outboxRepository } from '../outbox/outbox.repository';

export const metricsRouter = Router();

/** Prometheus text format. There is no authentication: restrict access to this path at the network or ingress layer. */
metricsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    let dbUp = 1;
    try {
      await healthRepository.pingDatabase();
    } catch {
      dbUp = 0;
    }
    const [pending, failed] = dbUp ? await Promise.all([outboxRepository.countByStatus('PENDING'), outboxRepository.countByStatus('FAILED')]) : [0, 0];
    res.type('text/plain; version=0.0.4').send(
      renderMetrics([
        { name: 'database_up', help: '1 when the database answers SELECT 1', value: dbUp },
        { name: 'outbox_events_pending', help: 'Outbox events waiting for delivery', value: pending },
        { name: 'outbox_events_failed', help: 'Outbox events that exhausted their retries', value: failed },
      ]),
    );
  }),
);
