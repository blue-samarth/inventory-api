import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { env } from '../config/env';
import { AppError } from '../shared/errors/AppError';

interface NormalizedError {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

function normalize(err: unknown): NormalizedError {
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
  const message =
    env.NODE_ENV === 'production' || !(err instanceof Error) ? 'Internal server error' : err.message;
  return { statusCode: 500, code: 'INTERNAL_ERROR', message };
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const { statusCode, code, message, details } = normalize(err);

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
