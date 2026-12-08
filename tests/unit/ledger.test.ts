import { describe, expect, it } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client';
import { reconcilePair, type LedgerEntry } from '../../src/modules/inventory/inventory.reconcile';
import { isRetryableTransactionError } from '../../src/shared/utils/transaction';
import { decodeCursor, encodeCursor, toCursorPage } from '../../src/shared/utils/cursor';

const D = (v: string | number) => new Prisma.Decimal(v);
let seq = 0n;
const row = (quantityChange: number, balanceAfter: number, unitCost: string | null, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  seq: ++seq,
  quantityChange,
  reservedChange: 0,
  balanceAfter,
  reservedAfter: 0,
  unitCost: unitCost === null ? null : D(unitCost),
  ...extra,
});

describe('reconcilePair', () => {
  it('accepts a consistent ledger and replays the weighted average', () => {
    // 10 @ 5, then 10 @ 7 -> average 6; then a sale of 4 leaves the average unchanged
    const ledger = [row(10, 10, '5'), row(10, 20, '7'), row(-4, 16, '6')];
    expect(reconcilePair({ quantityOnHand: 16, quantityReserved: 0, averageCost: D('6') }, ledger)).toEqual([]);
  });

  it('rounds the average to 4 places like the SQL does', () => {
    const ledger = [row(1, 1, '1'), row(2, 3, '2')]; // (1*1 + 2*2) / 3 = 1.6667
    expect(reconcilePair({ quantityOnHand: 3, quantityReserved: 0, averageCost: D('1.6667') }, ledger)).toEqual([]);
  });

  it('uses the incoming cost when stock was empty', () => {
    const ledger = [row(5, 5, '2'), row(-5, 0, '2'), row(3, 3, '9')];
    expect(reconcilePair({ quantityOnHand: 3, quantityReserved: 0, averageCost: D('9') }, ledger)).toEqual([]);
  });

  it('reports on hand, reserved and average cost mismatches', () => {
    const ledger = [row(10, 10, '5', { reservedChange: 3, reservedAfter: 3 })];
    const codes = reconcilePair({ quantityOnHand: 11, quantityReserved: 2, averageCost: D('4') }, ledger).map((i) => i.code);
    expect(codes).toEqual(['ON_HAND_MISMATCH', 'RESERVED_MISMATCH', 'AVERAGE_COST_MISMATCH']);
  });

  it('reports a broken balanceAfter chain once, with the offending seq', () => {
    const issues = reconcilePair({ quantityOnHand: 15, quantityReserved: 0, averageCost: D('1') }, [row(10, 10, '1'), row(5, 99, '1'), row(0, 150, null)]);
    const chain = issues.filter((i) => i.code === 'CHAIN_BROKEN');
    expect(chain).toHaveLength(1);
    expect(chain[0]).toMatchObject({ expected: '15/0', actual: '99/0' });
  });

  it('flags a negative running balance', () => {
    const issues = reconcilePair({ quantityOnHand: 0, quantityReserved: 0, averageCost: D('1') }, [row(2, 2, '1'), row(-5, -3, '1')]);
    expect(issues.some((i) => i.code === 'INVARIANT_VIOLATED')).toBe(true);
  });

  it('an empty ledger matches an empty balance', () => {
    expect(reconcilePair({ quantityOnHand: 0, quantityReserved: 0, averageCost: D(0) }, [])).toEqual([]);
  });
});

describe('transaction retry classification', () => {
  it('retries deadlocks and serialization failures only', () => {
    expect(isRetryableTransactionError(new Error('deadlock detected'))).toBe(true);
    expect(isRetryableTransactionError(new Error('could not serialize access due to concurrent update'))).toBe(true);
    expect(isRetryableTransactionError(Object.assign(new Error('x'), { code: '40P01' }))).toBe(true);
    expect(isRetryableTransactionError(new Error('Insufficient stock'))).toBe(false);
    expect(isRetryableTransactionError('boom')).toBe(false);
  });
});

describe('cursor pagination helpers', () => {
  it('round-trips a sequence number', () => {
    expect(decodeCursor(encodeCursor(123456789012345n))).toBe(123456789012345n);
  });

  it('rejects malformed cursors with a validation error', () => {
    for (const bad of ['', 'not-base64!!', Buffer.from('{"s":"abc"}').toString('base64url'), Buffer.from('nope').toString('base64url')]) {
      expect(() => decodeCursor(bad)).toThrow('Invalid cursor');
    }
  });

  it('returns a next cursor only when more rows exist', () => {
    const rows = [3n, 2n, 1n].map((s) => ({ seq: s }));
    const first = toCursorPage(rows, 2);
    expect(first.items.map((r) => r.seq)).toEqual([3n, 2n]);
    expect(decodeCursor(first.nextCursor!)).toBe(2n);
    expect(toCursorPage(rows, 3)).toEqual({ items: rows, nextCursor: null });
    expect(toCursorPage([], 5)).toEqual({ items: [], nextCursor: null });
  });
});
