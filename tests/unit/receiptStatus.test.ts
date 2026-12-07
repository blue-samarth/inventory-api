import { describe, expect, it } from 'vitest';
import { computePurchaseLines } from '../../src/modules/purchase-orders/purchaseOrder.totals';
import { nextStatusAfterReceipt } from '../../src/modules/purchase-orders/purchaseOrder.transitions';
import { nextStatusAfterReceive } from '../../src/modules/transfers/stockTransfer.transitions';

describe('purchase order status after a receipt', () => {
  it('is RECEIVED only when every line is complete', () => {
    expect(nextStatusAfterReceipt([{ quantityOrdered: 5, quantityReceived: 5 }])).toBe('RECEIVED');
    expect(
      nextStatusAfterReceipt([
        { quantityOrdered: 5, quantityReceived: 5 },
        { quantityOrdered: 3, quantityReceived: 2 },
      ]),
    ).toBe('PARTIALLY_RECEIVED');
    expect(nextStatusAfterReceipt([{ quantityOrdered: 5, quantityReceived: 0 }])).toBe('PARTIALLY_RECEIVED');
  });
});

describe('transfer status after a receive', () => {
  const line = (dispatched: number, received: number, damaged = 0, missing = 0) => ({
    quantityDispatched: dispatched,
    quantityReceived: received,
    quantityDamaged: damaged,
    quantityMissing: missing,
  });

  it('is RECEIVED when received + damaged + missing equals dispatched on every line', () => {
    expect(nextStatusAfterReceive([line(6, 4, 1, 1)])).toBe('RECEIVED');
    expect(nextStatusAfterReceive([line(6, 6), line(2, 0, 0, 2)])).toBe('RECEIVED');
  });

  it('stays PARTIALLY_RECEIVED while any line has an unaccounted remainder', () => {
    expect(nextStatusAfterReceive([line(6, 3)])).toBe('PARTIALLY_RECEIVED');
    expect(nextStatusAfterReceive([line(6, 6), line(2, 1, 0, 0)])).toBe('PARTIALLY_RECEIVED');
  });
});

describe('purchase order line calculation', () => {
  const costs = new Map([
    ['a', { costPrice: '10.50' }],
    ['b', { costPrice: 0.1 }],
  ]);

  it('defaults unitCost to the product cost price and keeps explicit costs', () => {
    const { rows, total } = computePurchaseLines(
      [
        { productId: 'a', quantityOrdered: 3 },
        { productId: 'b', quantityOrdered: 3 },
        { productId: 'a', quantityOrdered: 2, unitCost: '4.25' },
      ],
      costs,
    );
    expect(rows.map((r) => [r.unitCost.toString(), r.lineTotal.toString()])).toEqual([
      ['10.5', '31.5'],
      ['0.1', '0.3'],
      ['4.25', '8.5'],
    ]);
    expect(total.toString()).toBe('40.3');
  });

  it('is exact where binary floating point is not', () => {
    const lines = Array.from({ length: 10 }, () => ({ productId: 'b', quantityOrdered: 1 }));
    expect(computePurchaseLines(lines, costs).total.toString()).toBe('1'); // 10 x 0.1, not 0.9999999999999999
  });

  it('treats an unknown product as cost 0 and an empty order as 0', () => {
    expect(computePurchaseLines([{ productId: 'zzz', quantityOrdered: 4 }], costs).total.toString()).toBe('0');
    expect(computePurchaseLines([], costs).total.toString()).toBe('0');
  });
});
