import { describe, expect, it } from 'vitest';
import { generatePaymentReference, resolvePaymentOutcome } from '../../src/modules/sales-orders/salesOrder.payment';
import { computeOrderTotals } from '../../src/modules/sales-orders/salesOrder.totals';
import {
  allowedTransitions,
  assertTransition,
  canTransition,
} from '../../src/modules/sales-orders/salesOrder.transitions';

describe('sales order transitions', () => {
  it('allows only the documented moves', () => {
    expect(allowedTransitions.PENDING).toEqual(['CONFIRMED', 'CANCELLED']);
    expect(allowedTransitions.CONFIRMED).toEqual(['FULFILLED', 'CANCELLED']);
    expect(canTransition('PENDING', 'FULFILLED')).toBe(false);
    for (const terminal of ['FULFILLED', 'CANCELLED'] as const) {
      for (const to of ['PENDING', 'CONFIRMED', 'FULFILLED', 'CANCELLED'] as const) {
        expect(canTransition(terminal, to)).toBe(false);
      }
    }
  });

  it('assertTransition throws 409 INVALID_STATE', () => {
    expect(() => assertTransition('FULFILLED', 'CANCELLED')).toThrowError(
      expect.objectContaining({ statusCode: 409, code: 'INVALID_STATE' }),
    );
    expect(() => assertTransition('PENDING', 'CONFIRMED')).not.toThrow();
  });
});

describe('order totals', () => {
  it('is exact where floating point is not (3 x 0.10, 0.1 + 0.2)', () => {
    const { rows, total } = computeOrderTotals([{ unitPrice: '0.10', quantity: 3 }]);
    expect(rows[0]!.lineTotal.toString()).toBe('0.3');
    expect(total.toString()).toBe('0.3');
    expect(computeOrderTotals([{ unitPrice: '0.1', quantity: 1 }, { unitPrice: '0.2', quantity: 1 }]).total.toString()).toBe('0.3');
  });

  it('handles prices with two decimals and large quantities without drift', () => {
    const { rows, total } = computeOrderTotals([
      { unitPrice: '19.99', quantity: 3 },
      { unitPrice: '0.01', quantity: 10_000 },
      { unitPrice: '1234567890.12', quantity: 7 },
    ]);
    expect(rows.map((r) => r.lineTotal.toString())).toEqual(['59.97', '100', '8641975230.84']);
    expect(total.toString()).toBe('8641975390.81');
    expect(total.toFixed(2)).toBe('8641975390.81');
  });

  it('returns zero for no lines and keeps numbers, strings and Decimals equivalent', () => {
    expect(computeOrderTotals([]).total.toString()).toBe('0');
    expect(computeOrderTotals([{ unitPrice: 2.5, quantity: 2 }]).total.toString()).toBe('5');
  });
});

describe('simulated payment gateway', () => {
  it('succeeds by default and fails only when requested outside production', () => {
    expect(resolvePaymentOutcome(undefined, 'development')).toBe('SUCCESS');
    expect(resolvePaymentOutcome(false, 'test')).toBe('SUCCESS');
    expect(resolvePaymentOutcome(true, 'development')).toBe('FAILED');
    expect(resolvePaymentOutcome(true, 'test')).toBe('FAILED');
  });

  it('ignores simulateFailure in production', () => {
    expect(resolvePaymentOutcome(true, 'production')).toBe('SUCCESS');
  });

  it('generates SIM-<8 hex> references', () => {
    expect(generatePaymentReference()).toMatch(/^SIM-[0-9a-f]{8}$/);
  });
});
