import { describe, expect, it } from 'vitest';
import type { StockTransferStatus } from '../../src/generated/prisma/enums';
import {
  allowedTransitions,
  assertTransition,
  canReceive,
  canTransition,
} from '../../src/modules/transfers/stockTransfer.transitions';

const all = Object.keys(allowedTransitions) as StockTransferStatus[];

describe('stock transfer transitions', () => {
  it('allows the documented transitions', () => {
    expect(allowedTransitions.DRAFT).toEqual(['APPROVED', 'REJECTED', 'CANCELLED']);
    expect(canTransition('APPROVED', 'DISPATCHED')).toBe(true);
    expect(canTransition('APPROVED', 'CANCELLED')).toBe(true);
    expect(canTransition('DISPATCHED', 'PARTIALLY_RECEIVED')).toBe(true);
    expect(canTransition('DISPATCHED', 'RECEIVED')).toBe(true);
    expect(canTransition('PARTIALLY_RECEIVED', 'RECEIVED')).toBe(true);
  });

  it('forbids cancelling after dispatch, skipping steps, and leaving terminal states', () => {
    expect(canTransition('DISPATCHED', 'CANCELLED')).toBe(false);
    expect(canTransition('PARTIALLY_RECEIVED', 'CANCELLED')).toBe(false);
    expect(canTransition('DRAFT', 'DISPATCHED')).toBe(false);
    expect(canTransition('APPROVED', 'REJECTED')).toBe(false);
    for (const terminal of ['REJECTED', 'RECEIVED', 'CANCELLED'] as const) {
      for (const to of all) expect(canTransition(terminal, to)).toBe(false);
    }
  });

  it('assertTransition throws 409 INVALID_STATE', () => {
    expect(() => assertTransition('DRAFT', 'DISPATCHED')).toThrowError(
      expect.objectContaining({ statusCode: 409, code: 'INVALID_STATE' }),
    );
    expect(() => assertTransition('DRAFT', 'APPROVED')).not.toThrow();
  });

  it('only DISPATCHED and PARTIALLY_RECEIVED can receive', () => {
    expect(all.filter(canReceive).sort()).toEqual(['DISPATCHED', 'PARTIALLY_RECEIVED']);
  });
});
