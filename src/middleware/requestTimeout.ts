import type { RequestHandler } from 'express';
import { metrics } from '../observability/metrics';

/**
 * Answers 503 when a request runs longer than `ms`. Node cannot cancel the running handler: its transaction still
 * commits or rolls back on its own, which is why idempotency keys are kept (not released) after a timeout.
 */
export function requestTimeout(ms: number): RequestHandler {
  return (req, res, next) => {
    const timer = setTimeout(() => {
      if (res.headersSent) return;
      res.locals['timedOut'] = true;
      metrics.httpTimeouts.inc();
      req.log.warn({ timeoutMs: ms }, 'Request timed out');
      res.status(503).json({ success: false, error: { code: 'REQUEST_TIMEOUT', message: 'The request took too long to complete' } });
    }, ms);
    timer.unref();
    const clear = () => clearTimeout(timer);
    res.on('finish', clear);
    res.on('close', clear);
    next();
  };
}
