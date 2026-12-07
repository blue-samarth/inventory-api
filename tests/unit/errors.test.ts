import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { ZodError, z } from 'zod';
import { Prisma } from '../../src/generated/prisma/client';
import { errorHandler } from '../../src/middleware/errorHandler';
import { normalizeError } from '../../src/middleware/normalizeError';
import { notFound } from '../../src/middleware/notFound';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  InsufficientReservationError,
  InsufficientStockError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../src/shared/errors/AppError';
import { asyncHandler } from '../../src/shared/utils/asyncHandler';

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: 'test', ...(meta ? { meta } : {}) });

describe('AppError classes', () => {
  it('carry status, code and details', () => {
    expect(new NotFoundError()).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    expect(new ValidationError('bad', [1])).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR', details: [1] });
    expect(new ConflictError()).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    expect(new ConflictError('x', { a: 1 }, 'CUSTOM')).toMatchObject({ code: 'CUSTOM', details: { a: 1 } });
    expect(new UnauthorizedError()).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
    expect(new ForbiddenError()).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    expect(new InsufficientStockError(5, 2)).toMatchObject({ statusCode: 409, code: 'INSUFFICIENT_STOCK', details: { requested: 5, available: 2 } });
    expect(new InsufficientReservationError(5, 2)).toMatchObject({ code: 'INSUFFICIENT_RESERVATION', details: { requested: 5, reserved: 2 } });
  });

  it('are Errors with their own class name and instanceof AppError', () => {
    const err = new NotFoundError('gone');
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AppError);
    expect(err.name).toBe('NotFoundError');
    expect(err.message).toBe('gone');
  });
});

describe('normalizeError', () => {
  it('maps AppError as-is', () => {
    expect(normalizeError(new ConflictError('dup', { id: 1 }, 'DUP'), true)).toEqual({
      statusCode: 409,
      code: 'DUP',
      message: 'dup',
      details: { id: 1 },
    });
  });

  it('maps ZodError to 400 with field-level details', () => {
    const result = z.object({ a: z.string(), b: z.object({ c: z.number() }) }).safeParse({ b: { c: 'x' } });
    if (result.success) throw new Error('expected failure');
    const normalized = normalizeError(result.error, false);
    expect(normalized).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    expect((normalized.details as { field: string }[]).map((d) => d.field)).toEqual(['a', 'b.c']);
    expect(result.error).toBeInstanceOf(ZodError);
  });

  it('maps Prisma P2002 to 409 and P2025 to 404, other known codes to 500', () => {
    expect(normalizeError(prismaError('P2002', { target: ['sku'] }), true)).toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
      details: { target: ['sku'] },
    });
    expect(normalizeError(prismaError('P2025'), true)).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    expect(normalizeError(prismaError('P2003'), true)).toMatchObject({ statusCode: 500, code: 'INTERNAL_ERROR' });
  });

  it('exposes the real message of unknown errors outside production only', () => {
    const err = new Error('secret database detail');
    expect(normalizeError(err, false)).toEqual({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'secret database detail' });
    expect(normalizeError(err, true)).toEqual({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' });
    expect(normalizeError('a string', false).message).toBe('Internal server error');
    expect(normalizeError(undefined, false).statusCode).toBe(500);
  });
});

function fakeHttp({ headersSent = false }: { headersSent?: boolean } = {}) {
  const log = { error: vi.fn(), warn: vi.fn() };
  const sent: { status?: number; body?: unknown } = {};
  const res = {
    headersSent,
    status(code: number) {
      sent.status = code;
      return this;
    },
    json(body: unknown) {
      sent.body = body;
      return this;
    },
  };
  return { req: { log } as unknown as Request, res: res as unknown as Response, sent, log, next: vi.fn() };
}

describe('errorHandler middleware', () => {
  it('responds with the standard error shape and logs 4xx as warn', () => {
    const { req, res, sent, log, next } = fakeHttp();
    errorHandler(new NotFoundError('missing', { id: 7 }), req, res, next);
    expect(sent).toEqual({
      status: 404,
      body: { success: false, error: { code: 'NOT_FOUND', message: 'missing', details: { id: 7 } } },
    });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('omits details when there are none and logs 5xx as error', () => {
    const { req, res, sent, log, next } = fakeHttp();
    errorHandler(new Error('kaput'), req, res, next);
    expect(sent.status).toBe(500);
    expect(sent.body).toEqual({ success: false, error: { code: 'INTERNAL_ERROR', message: 'kaput' } });
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('delegates to Express when headers were already sent', () => {
    const { req, res, sent, next } = fakeHttp({ headersSent: true });
    const err = new Error('late');
    errorHandler(err, req, res, next);
    expect(next).toHaveBeenCalledWith(err);
    expect(sent.status).toBeUndefined();
  });
});

describe('notFound and asyncHandler', () => {
  it('notFound forwards a 404 naming the route', () => {
    const next = vi.fn();
    notFound({ method: 'GET', originalUrl: '/nope' } as Request, {} as Response, next);
    const err = next.mock.calls[0]![0] as NotFoundError;
    expect(err).toBeInstanceOf(NotFoundError);
    expect(err.message).toBe('Route GET /nope not found');
  });

  it('asyncHandler forwards rejections to next and ignores success', async () => {
    const failure = new Error('async failure');
    const next = vi.fn();
    asyncHandler(() => Promise.reject(failure))({} as Request, {} as Response, next);
    await new Promise((resolve) => setImmediate(resolve));
    expect(next).toHaveBeenCalledWith(failure);

    const okNext = vi.fn();
    asyncHandler(() => Promise.resolve())({} as Request, {} as Response, okNext);
    await new Promise((resolve) => setImmediate(resolve));
    expect(okNext).not.toHaveBeenCalled();
  });
});
