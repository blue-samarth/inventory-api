import type { RequestHandler } from 'express';
import { metrics, normalizeRoute } from '../observability/metrics';

export const httpMetrics: RequestHandler = (req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = normalizeRoute(req.originalUrl);
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    metrics.httpRequests.inc({ method: req.method, route, status: res.statusCode });
    metrics.httpDuration.observe({ method: req.method, route }, seconds);
  });
  next();
};
