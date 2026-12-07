import { describe, expect, it } from 'vitest';
import { adjustSchema, receiveSchema } from '../../src/modules/inventory/inventory.schema';
import { createLocationSchema, updateLocationSchema } from '../../src/modules/locations/locations.schema';
import { createProductSchema, updateProductSchema } from '../../src/modules/products/products.schema';
import {
  productMovementQuerySchema,
  purchasesQuerySchema,
  salesSummaryQuerySchema,
} from '../../src/modules/reports/reports.schema';
import { createSalesOrderSchema, paySalesOrderSchema } from '../../src/modules/sales-orders/sales-orders.schema';
import { receiveTransferSchema } from '../../src/modules/transfers/transfers.schema';

const id = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';
const id2 = '4f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';

describe('product schemas', () => {
  const base = { name: 'Widget', categoryId: id, brandId: id2, unitPrice: 10, costPrice: '5.5' };

  it('normalizes the SKU (trim + uppercase) and validates its shape', () => {
    expect(createProductSchema.parse({ ...base, sku: '  ab-12_x ' }).sku).toBe('AB-12_X');
    for (const sku of ['ab', 'a'.repeat(51), 'has space', 'bad!', '']) {
      expect(createProductSchema.safeParse({ ...base, sku }).success, sku).toBe(false);
    }
  });

  it('does not enforce costPrice <= unitPrice', () => {
    expect(createProductSchema.safeParse({ ...base, sku: 'ABC', unitPrice: 1, costPrice: 99 }).success).toBe(true);
  });

  it('update schema is strict (SKU immutable) and needs at least one field', () => {
    expect(updateProductSchema.safeParse({ sku: 'NEW' }).success).toBe(false);
    expect(updateProductSchema.safeParse({}).success).toBe(false);
    expect(updateProductSchema.safeParse({ name: 'x', description: null }).success).toBe(true);
  });
});

describe('location schemas', () => {
  it('uppercases the code and restricts the type', () => {
    expect(createLocationSchema.parse({ code: 'st-01', name: 'S', type: 'STORE' }).code).toBe('ST-01');
    expect(createLocationSchema.safeParse({ code: 'st-01', name: 'S', type: 'KIOSK' }).success).toBe(false);
    expect(createLocationSchema.safeParse({ code: 'x', name: 'S', type: 'STORE' }).success).toBe(false);
  });

  it('update schema rejects the immutable type', () => {
    expect(updateLocationSchema.safeParse({ type: 'WAREHOUSE' }).success).toBe(false);
    expect(updateLocationSchema.safeParse({ city: null }).success).toBe(true);
  });
});

describe('inventory schemas', () => {
  it('bounds quantities to 1..1,000,000 integers', () => {
    const ok = { productId: id, locationId: id2 };
    expect(receiveSchema.safeParse({ ...ok, quantity: 1_000_000 }).success).toBe(true);
    for (const quantity of [0, -1, 1.5, 1_000_001]) {
      expect(receiveSchema.safeParse({ ...ok, quantity }).success, String(quantity)).toBe(false);
    }
  });

  it('adjust needs a non-zero bounded change and a reason', () => {
    const ok = { productId: id, locationId: id2, reason: 'recount' };
    expect(adjustSchema.safeParse({ ...ok, quantityChange: -5 }).success).toBe(true);
    expect(adjustSchema.safeParse({ ...ok, quantityChange: 0 }).success).toBe(false);
    expect(adjustSchema.safeParse({ ...ok, quantityChange: 1_000_001 }).success).toBe(false);
    expect(adjustSchema.safeParse({ productId: id, locationId: id2, quantityChange: 1 }).success).toBe(false);
  });
});

describe('sales and transfer schemas', () => {
  it('sales order: 1..100 unique lines, quantity 1..10,000', () => {
    const line = { productId: id, quantity: 1 };
    expect(createSalesOrderSchema.safeParse({ locationId: id2, items: [line] }).success).toBe(true);
    expect(createSalesOrderSchema.safeParse({ locationId: id2, items: [] }).success).toBe(false);
    expect(createSalesOrderSchema.safeParse({ locationId: id2, items: [line, line] }).success).toBe(false);
    expect(createSalesOrderSchema.safeParse({ locationId: id2, items: [{ ...line, quantity: 10_001 }] }).success).toBe(false);
  });

  it('payment body never accepts an amount', () => {
    expect(paySalesOrderSchema.safeParse({ method: 'CASH' }).success).toBe(true);
    expect(paySalesOrderSchema.safeParse({ method: 'CASH', amount: 1 }).success).toBe(false);
    expect(paySalesOrderSchema.safeParse({ method: 'BITCOIN' }).success).toBe(false);
  });

  it('transfer receive lines default damaged and missing to 0 and need a positive total', () => {
    const parsed = receiveTransferSchema.parse({ items: [{ productId: id, quantityReceived: 2 }] });
    expect(parsed.items[0]).toMatchObject({ quantityDamaged: 0, quantityMissing: 0 });
    expect(receiveTransferSchema.safeParse({ items: [{ productId: id, quantityReceived: 0 }] }).success).toBe(false);
    expect(receiveTransferSchema.safeParse({ items: [{ productId: id, quantityReceived: 0, quantityMissing: 2 }] }).success).toBe(true);
  });
});

describe('report query schemas', () => {
  it('parses date-only bounds as inclusive UTC day boundaries', () => {
    const q = salesSummaryQuerySchema.parse({ from: '2026-03-10', to: '2026-03-10' });
    expect(q.from?.toISOString()).toBe('2026-03-10T00:00:00.000Z');
    expect(q.to?.toISOString()).toBe('2026-03-10T23:59:59.999Z');
    expect(salesSummaryQuerySchema.parse({ from: '2026-03-10T05:30:00.000Z' }).from?.toISOString()).toBe('2026-03-10T05:30:00.000Z');
  });

  it('rejects malformed dates, reversed ranges and ranges over 366 days', () => {
    expect(salesSummaryQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
    expect(salesSummaryQuerySchema.safeParse({ from: '2026-02-30' }).success).toBe(false);
    expect(salesSummaryQuerySchema.safeParse({ from: '2026-03-31', to: '2026-03-01' }).success).toBe(false);
    expect(purchasesQuerySchema.safeParse({ from: '2025-01-01', to: '2026-01-01' }).success).toBe(true); // 366 days
    expect(purchasesQuerySchema.safeParse({ from: '2025-01-01', to: '2026-01-02' }).success).toBe(false); // 367 days
  });

  it('groupBy=day needs both bounds; defaults are location / supplier', () => {
    expect(salesSummaryQuerySchema.safeParse({ groupBy: 'day' }).success).toBe(false);
    expect(salesSummaryQuerySchema.safeParse({ groupBy: 'day', from: '2026-01-01', to: '2026-01-31' }).success).toBe(true);
    expect(salesSummaryQuerySchema.parse({}).groupBy).toBe('location');
    expect(purchasesQuerySchema.parse({}).groupBy).toBe('supplier');
  });

  it('product movement requires a product id', () => {
    expect(productMovementQuerySchema.safeParse({}).success).toBe(false);
    expect(productMovementQuerySchema.safeParse({ productId: id }).success).toBe(true);
    expect(productMovementQuerySchema.safeParse({ productId: id, type: 'NOPE' }).success).toBe(false);
  });
});
