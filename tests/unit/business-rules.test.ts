import { describe, expect, it } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client';
import { convertQuantity, costPerBaseUnit, toBaseQuantity, unitFactors } from '../../src/modules/products/products.uom';
import { returnableQuantity, canTransition as prCan, allowedTransitions as prMap } from '../../src/modules/purchase-returns/purchaseReturn.transitions';
import { refundForLine } from '../../src/modules/sales-returns/salesReturn.refund';
import { computeOrderTotals } from '../../src/modules/sales-orders/salesOrder.totals';
import { allowedTransitions as scMap, canTransition as scCan, varianceOf } from '../../src/modules/stock-counts/stockCount.transitions';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('order totals with discount and tax', () => {
  const lines = [{ unitPrice: '19.99', quantity: 3 }, { unitPrice: '0.10', quantity: 3 }];

  it('computes subtotal - discount + tax with exact decimals', () => {
    const t = computeOrderTotals(lines, '10.00', '8.25');
    expect(t.subtotal.toFixed(2)).toBe('60.27');
    // taxable 50.27 * 8.25% = 4.147275 -> 4.15
    expect(t.tax.toFixed(2)).toBe('4.15');
    expect(t.total.toFixed(2)).toBe('54.42');
  });

  it('keeps 3 x 0.10 exact and defaults to no discount or tax', () => {
    const t = computeOrderTotals([{ unitPrice: '0.10', quantity: 3 }]);
    expect(t.total.toFixed(2)).toBe('0.30');
    expect(t.discount.toFixed(2)).toBe('0.00');
    expect(t.tax.toFixed(2)).toBe('0.00');
  });

  it('rounds tax half up', () => {
    expect(computeOrderTotals([{ unitPrice: '0.50', quantity: 1 }], 0, '1').tax.toFixed(2)).toBe('0.01'); // 0.005 -> 0.01
    expect(computeOrderTotals([{ unitPrice: '0.49', quantity: 1 }], 0, '1').tax.toFixed(2)).toBe('0.00'); // 0.0049
  });

  it('rejects a discount above the subtotal, negative values and a tax rate above 100', () => {
    expect(() => computeOrderTotals(lines, '60.28')).toThrow(RangeError);
    expect(() => computeOrderTotals(lines, '-1')).toThrow(RangeError);
    expect(() => computeOrderTotals(lines, 0, '100.01')).toThrow(RangeError);
    expect(computeOrderTotals(lines, '60.27').total.toFixed(2)).toBe('0.00');
  });
});

describe('sales return refunds', () => {
  const order = { subtotalAmount: '100.00', totalAmount: '99.00' }; // e.g. 10% discount then 10% tax
  const line = { lineTotal: '40.00', quantity: 4 };

  it('refunds the line share of what was actually paid', () => {
    expect(refundForLine(line, 1, order, D('99')).toFixed(2)).toBe('9.90');
    expect(refundForLine(line, 4, order, D('99')).toFixed(2)).toBe('39.60');
  });

  it('never refunds more than what remains', () => {
    expect(refundForLine(line, 4, order, D('5')).toFixed(2)).toBe('5.00');
    expect(refundForLine(line, 1, order, D(0)).toFixed(2)).toBe('0.00');
  });

  it('handles a zero subtotal', () => {
    expect(refundForLine({ lineTotal: '0', quantity: 1 }, 1, { subtotalAmount: 0, totalAmount: 0 }, D(0)).toFixed(2)).toBe('0.00');
  });
});

describe('units of measure', () => {
  const factors = unitFactors('pcs', [{ unit: 'BOX', factor: 12 }, { unit: 'PALLET', factor: 480 }]);

  it('knows the base unit and converts to base quantities', () => {
    expect(toBaseQuantity(factors, 'pcs', 7)).toBe(7);
    expect(toBaseQuantity(factors, 'box', 3)).toBe(36);
    expect(toBaseQuantity(factors, 'CRATE', 1)).toBeNull();
  });

  it('converts between units exactly and flags fractions', () => {
    expect(convertQuantity(factors, 'PALLET', 'BOX', 1)).toEqual({ result: '40', exact: true });
    expect(convertQuantity(factors, 'BOX', 'PALLET', 1)).toEqual({ result: '0.025', exact: false });
    expect(convertQuantity(factors, 'BOX', 'PCS', 2.5)).toEqual({ result: '30', exact: true });
    expect(convertQuantity(factors, 'BOX', 'NOPE', 1)).toBeNull();
  });

  it('derives the cost of one base unit', () => {
    expect(costPerBaseUnit('60', 12).toFixed(4)).toBe('5.0000');
    expect(costPerBaseUnit('10', 3).toFixed(4)).toBe('3.3333');
  });
});

describe('stock count and purchase return state machines', () => {
  it('stock counts: OPEN is the only state with exits', () => {
    expect(scCan('OPEN', 'POSTED')).toBe(true);
    expect(scCan('OPEN', 'CANCELLED')).toBe(true);
    for (const done of ['POSTED', 'CANCELLED'] as const) {
      expect(scMap[done]).toEqual([]);
      expect(scCan(done, 'OPEN')).toBe(false);
    }
  });

  it('stock count variance is counted minus system, null until counted', () => {
    expect(varianceOf({ productId: 'p', systemQuantity: 10, countedQuantity: 7 })).toBe(-3);
    expect(varianceOf({ productId: 'p', systemQuantity: 10, countedQuantity: 12 })).toBe(2);
    expect(varianceOf({ productId: 'p', systemQuantity: 10, countedQuantity: null })).toBeNull();
  });

  it('purchase returns: DRAFT -> SHIPPED -> CREDITED, cancel only from DRAFT', () => {
    expect(prCan('DRAFT', 'SHIPPED')).toBe(true);
    expect(prCan('DRAFT', 'CANCELLED')).toBe(true);
    expect(prCan('SHIPPED', 'CREDITED')).toBe(true);
    expect(prCan('SHIPPED', 'CANCELLED')).toBe(false);
    expect(prCan('DRAFT', 'CREDITED')).toBe(false);
    expect(prMap.CREDITED).toEqual([]);
    expect(prMap.CANCELLED).toEqual([]);
  });

  it('returnable quantity never goes negative', () => {
    expect(returnableQuantity(10, 4)).toBe(6);
    expect(returnableQuantity(10, 10)).toBe(0);
    expect(returnableQuantity(3, 5)).toBe(0);
  });
});
