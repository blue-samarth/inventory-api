import { describe, expect, it } from 'vitest';
import type { PurchaseOrderStatus } from '../../src/generated/prisma/enums';
import {
  allowedTransitions,
  assertTransition,
  canReceive,
  canTransition,
} from '../../src/modules/purchase-orders/purchaseOrder.transitions';

const all = Object.keys(allowedTransitions) as PurchaseOrderStatus[];

describe('purchase order transitions', () => {
  it('allows the documented transitions', () => {
    expect(canTransition('DRAFT', 'SUBMITTED')).toBe(true);
    expect(canTransition('DRAFT', 'CANCELLED')).toBe(true);
    expect(canTransition('SUBMITTED', 'PARTIALLY_RECEIVED')).toBe(true);
    expect(canTransition('SUBMITTED', 'RECEIVED')).toBe(true);
    expect(canTransition('SUBMITTED', 'CANCELLED')).toBe(true);
    expect(canTransition('PARTIALLY_RECEIVED', 'RECEIVED')).toBe(true);
    expect(canTransition('PARTIALLY_RECEIVED', 'CLOSED')).toBe(true);
  });

  it('rejects everything else, and terminal states have no exits', () => {
    expect(canTransition('DRAFT', 'RECEIVED')).toBe(false);
    expect(canTransition('SUBMITTED', 'CLOSED')).toBe(false);
    expect(canTransition('PARTIALLY_RECEIVED', 'CANCELLED')).toBe(false);
    for (const terminal of ['RECEIVED', 'CANCELLED', 'CLOSED'] as const) {
      for (const to of all) expect(canTransition(terminal, to)).toBe(false);
    }
  });

  it('assertTransition throws a 409 INVALID_STATE error', () => {
    expect(() => assertTransition('DRAFT', 'CLOSED')).toThrowError(
      expect.objectContaining({ statusCode: 409, code: 'INVALID_STATE' }),
    );
    expect(() => assertTransition('DRAFT', 'SUBMITTED')).not.toThrow();
  });

  it('only SUBMITTED and PARTIALLY_RECEIVED can receive goods', () => {
    expect(all.filter(canReceive).sort()).toEqual(['PARTIALLY_RECEIVED', 'SUBMITTED']);
  });
});
