import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { validate } from '../../src/middleware/validate';
import { ValidationError } from '../../src/shared/errors/AppError';
import { z } from 'zod';
import {
  booleanQuerySchema,
  idParamSchema,
  moneySchema,
  paginationQuerySchema,
} from '../../src/shared/schemas/common';
import { paginatedBody, toSkipTake } from '../../src/shared/utils/pagination';

describe('pagination helpers', () => {
  it('computes skip and take', () => {
    expect(toSkipTake({ page: 1, limit: 20 })).toEqual({ skip: 0, take: 20 });
    expect(toSkipTake({ page: 3, limit: 25 })).toEqual({ skip: 50, take: 25 });
  });

  it('builds the paginated response body', () => {
    expect(paginatedBody({ items: ['a', 'b'], total: 7 }, { page: 2, limit: 2 })).toEqual({
      success: true,
      data: ['a', 'b'],
      meta: { page: 2, limit: 2, total: 7 },
    });
  });

  it('paginationQuerySchema defaults to page 1, limit 20 and caps limit at 100', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(paginationQuerySchema.parse({ page: '4', limit: '100' })).toEqual({ page: 4, limit: 100 });
    for (const bad of [{ limit: '101' }, { limit: '0' }, { page: '0' }, { page: '1.5' }, { page: 'x' }]) {
      expect(paginationQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('common schemas', () => {
  it('moneySchema accepts non-negative amounts with up to 2 decimals, as number or string', () => {
    expect(moneySchema.parse(19.99)).toBe('19.99');
    expect(moneySchema.parse('0')).toBe('0');
    expect(moneySchema.parse(' 12.5 ')).toBe('12.5');
    expect(moneySchema.parse('9999999999.99')).toBe('9999999999.99');
    for (const bad of ['-1', '1.234', '1e3', 'abc', '', '12345678901', 1.001, -0.5]) {
      expect(moneySchema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });

  it('booleanQuerySchema converts only "true" and "false"', () => {
    expect(booleanQuerySchema.parse('true')).toBe(true);
    expect(booleanQuerySchema.parse('false')).toBe(false);
    expect(booleanQuerySchema.safeParse('yes').success).toBe(false);
  });

  it('idParamSchema requires a UUID', () => {
    expect(idParamSchema.safeParse({ id: '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d' }).success).toBe(true);
    expect(idParamSchema.safeParse({ id: '123' }).success).toBe(false);
  });
});

describe('validate middleware', () => {
  const run = (schemas: Parameters<typeof validate>[0], req: object) => {
    const next = vi.fn() as unknown as NextFunction & ReturnType<typeof vi.fn>;
    validate(schemas)(req as Request, {} as Response, next);
    return next;
  };

  it('replaces body, query and params with the parsed values', () => {
    const req = { body: { n: '5' }, query: { page: '2' }, params: { id: '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d' } } as Record<string, unknown>;
    const next = run(
      { body: z.object({ n: z.coerce.number() }), query: paginationQuerySchema, params: idParamSchema },
      req,
    );
    expect(next).toHaveBeenCalledWith(undefined);
    expect(req['body']).toEqual({ n: 5 });
    expect(req['query']).toEqual({ page: 2, limit: 20 });
  });

  it('collects failures from every part as a ValidationError with located field details', () => {
    const next = run(
      { body: z.object({ name: z.string() }), params: idParamSchema },
      { body: {}, params: { id: 'nope' }, query: {} },
    );
    const err = next.mock.calls[0]![0] as ValidationError;
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.statusCode).toBe(400);
    expect(err.details).toEqual([
      { location: 'body', field: 'name', message: expect.any(String) },
      { location: 'params', field: 'id', message: expect.any(String) },
    ]);
  });

  it('skips parts without a schema', () => {
    const req = { body: { keep: 1 }, query: {}, params: {} };
    expect(run({}, req)).toHaveBeenCalledWith(undefined);
    expect(req.body).toEqual({ keep: 1 });
  });
});
