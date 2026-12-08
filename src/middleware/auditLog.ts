import type { RequestHandler } from 'express';
import { auditLogRepository } from '../modules/audit-logs/audit-logs.repository';
import { logger } from '../config/logger';
import type { Prisma } from '../generated/prisma/client';

const SECRET_KEY = /pass(word)?|token|secret|authorization|signature/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const UUID_G = new RegExp(UUID.source, 'gi');
const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1)]),
  );
}

/** There is no authentication, so the actor is whatever the caller claims in X-Actor. Treat it as informational. */
export function actorOf(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  const cleaned = (raw ?? '').replace(/[^\w@.\- ]/g, '').trim().slice(0, 100);
  return cleaned || 'anonymous';
}

export function describeRequest(method: string, originalUrl: string) {
  const path = originalUrl.split('?')[0]!;
  const segments = path.replace(/^\/api\/v1\//, '').split('/');
  return {
    action: `${method} ${path.replace(UUID_G, ':id')}`,
    resourceType: segments[0] ?? 'unknown',
    resourceId: path.match(UUID)?.[0] ?? null,
  };
}

/**
 * Records successful state-changing API calls. The row is written after the response is sent, so it is a best-effort
 * trail of who did what; the inventory ledger remains the transactional record of stock changes.
 */
export const auditLog: RequestHandler = (req, res, next) => {
  if (!MUTATING.has(req.method)) {
    next();
    return;
  }
  let responseBody: unknown;
  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    responseBody = body;
    return originalJson(body);
  };
  res.on('finish', () => {
    if (res.statusCode >= 400 || res.getHeader('Idempotent-Replayed')) return;
    const { action, resourceType, resourceId } = describeRequest(req.method, req.originalUrl);
    const created = (responseBody as { data?: { id?: unknown } } | undefined)?.data?.id;
    auditLogRepository
      .create({
        actor: actorOf(req.headers['x-actor']),
        action,
        resourceType,
        resourceId: resourceId ?? (typeof created === 'string' ? created : null),
        requestId: String(req.id ?? ''),
        statusCode: res.statusCode,
          changes: { request: redact(req.body) } as Prisma.InputJsonValue,
      })
      .catch((err: unknown) => logger.error({ err, action }, 'Failed to write audit log'));
  });
  next();
};
