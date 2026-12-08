import type { ErrorRequestHandler } from 'express';
import { env } from '../config/env';
import { metrics } from '../observability/metrics';
import { normalizeError } from './normalizeError';

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const { statusCode, code, message, details } = normalizeError(err, env.NODE_ENV === 'production');

  if (code === 'INSUFFICIENT_STOCK' || code === 'INSUFFICIENT_RESERVATION') metrics.movementRejections.inc({ reason: code });

  if (statusCode >= 500) {
    req.log.error({ err }, message);
  } else {
    req.log.warn({ err: { code, message, details } }, message);
  }

  res.status(statusCode).json({
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  });
};
