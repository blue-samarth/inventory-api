import { ZodError } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { AppError } from '../shared/errors/AppError';

export interface NormalizedError {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

/** Pure mapping of any thrown value to an HTTP error response. Internal messages are hidden in production. */
export function normalizeError(err: unknown, isProduction: boolean): NormalizedError {
  if (err instanceof AppError) {
    return { statusCode: err.statusCode, code: err.code, message: err.message, details: err.details };
  }
  if (err instanceof ZodError) {
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return { statusCode: 409, code: 'CONFLICT', message: 'Unique constraint violation', details: err.meta };
    }
    if (err.code === 'P2025') {
      return { statusCode: 404, code: 'NOT_FOUND', message: 'Record not found', details: err.meta };
    }
  }
  // Errors raised by Express/body-parser (malformed JSON, payload too large) carry their own 4xx status.
  const http = err as { status?: unknown; type?: unknown; expose?: unknown } | null;
  if (typeof http?.status === 'number' && http.status >= 400 && http.status < 500 && http.expose === true) {
    const message = err instanceof Error ? err.message : 'Bad request';
    if (http.type === 'entity.too.large') return { statusCode: 413, code: 'PAYLOAD_TOO_LARGE', message };
    if (http.type === 'entity.parse.failed') return { statusCode: 400, code: 'INVALID_JSON', message: 'Malformed JSON body' };
    return { statusCode: http.status, code: 'BAD_REQUEST', message };
  }
  const message = isProduction || !(err instanceof Error) ? 'Internal server error' : err.message;
  return { statusCode: 500, code: 'INTERNAL_ERROR', message };
}
