import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { action, receiveLines } from '../helpers/transfers';
import { orderAction, pay } from '../helpers/sales';
import { receive } from '../helpers/procurement';
import { truncateAll } from '../setup';

const api = '/api/v1';
const post = async <T = { id: string }>(path: string, body: object, status = 201): Promise<T> => {
  const res = await request(app).post(`${api}${path}`).send(body);
  expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(status);
  return res.body.data as T;
};
const get = (path: string) => request(app).get(`${api}${path}`);
const pick = <T extends object>(rows: T[], key: keyof T, fields: (keyof T)[]) =>
  Object.fromEntries(rows.map((r) => [String(r[key]), Object.fromEntries(fields.map((f) => [f, r[f]]))]));

async function stock(productId: string, locationId: string) {
  const row = await prisma.inventory.findUnique({ where: { productId_locationId: { productId, locationId } } });
  return { onHand: row?.quantityOnHand ?? 0, reserved: row?.quantityReserved ?? 0 };
}

/** Every inventory row equals the sum of its ledger rows, and no row is negative or over-reserved. */
async function assertLedgerInvariants(): Promise<void> {
  const rows = await prisma.inventory.findMany();
  const sums = await prisma.inventoryTransaction.groupBy({
    by: ['productId', 'locationId'],
    _sum: { quantityChange: true, reservedChange: true },
  });
  const sumFor = new Map(sums.map((s) => [`${s.productId}:${s.locationId}`, s._sum]));
  for (const row of rows) {
    const s = sumFor.get(`${row.productId}:${row.locationId}`);
    expect(s?.quantityChange ?? 0, 'onHand vs ledger').toBe(row.quantityOnHand);
    expect(s?.reservedChange ?? 0, 'reserved vs ledger').toBe(row.quantityReserved);
    expect(row.quantityOnHand).toBeGreaterThanOrEqual(0);
    expect(row.quantityReserved).toBeGreaterThanOrEqual(0);
    expect(row.quantityReserved).toBeLessThanOrEqual(row.quantityOnHand);
  }
  expect(sumFor.size).toBe(rows.length);
}

async function catalogue(products: { sku: string; unitPrice: string; costPrice: string }[]) {
  const category = await post('/categories', { name: 'General' });
  const brand = await post('/brands', { name: 'Acme' });
  const created = [];
  for (const p of products) {
    created.push(await post('/products', { name: `Product ${p.sku}`, categoryId: category.id, brandId: brand.id, ...p }));
  }
  return { category, brand, products: created };
}

const location = (code: string, type: 'STORE' | 'WAREHOUSE') => post('/locations', { code, name: `Location ${code}`, type });

describe('e2e workflows', () => {
  beforeEach(truncateAll);

  it('scenario 1: full retail cycle reconciles across inventory and reports', async () => {
    const { products: [a, b] } = await catalogue([
      { sku: 'AAA', unitPrice: '20.00', costPrice: '12.00' },
      { sku: 'BBB', unitPrice: '8.00', costPrice: '5.00' },
    ]) as { products: { id: string }[] };
    const wh1 = await location('WH1', 'WAREHOUSE');
    const st1 = await location('ST1', 'STORE');
    const st2 = await location('ST2', 'STORE');

    // procurement: PO of 100 A and 50 B, received in two partial receipts
    const supplier = await post('/suppliers', { code: 'SUP1', name: 'Supplier One' });
    const po = await post<{ id: string; items: { id: string; productId: string }[] }>('/purchase-orders', {
      supplierId: supplier.id,
      destinationLocationId: wh1.id,
      items: [
        { productId: a!.id, quantityOrdered: 100, unitCost: '12.00' },
        { productId: b!.id, quantityOrdered: 50, unitCost: '5.00' },
      ],
    });
    await post(`/purchase-orders/${po.id}/submit`, {}, 200);
    const itemA = po.items.find((i) => i.productId === a!.id)!.id;
    const itemB = po.items.find((i) => i.productId === b!.id)!.id;
    const r1 = await receive(po.id, [{ purchaseOrderItemId: itemA, quantity: 60 }, { purchaseOrderItemId: itemB, quantity: 20 }]);
    expect(r1.status).toBe(201);
    expect((await get(`/purchase-orders/${po.id}`)).body.data.status).toBe('PARTIALLY_RECEIVED');
    const r2 = await receive(po.id, [{ purchaseOrderItemId: itemA, quantity: 40 }, { purchaseOrderItemId: itemB, quantity: 30 }]);
    expect(r2.status).toBe(201);
    expect((await get(`/purchase-orders/${po.id}`)).body.data.status).toBe('RECEIVED');
    expect(await stock(a!.id, wh1.id)).toEqual({ onHand: 100, reserved: 0 });

    // transfer WH1 -> ST1 with 1 damaged and 1 missing
    const tr = await post<{ id: string }>('/transfers', {
      sourceLocationId: wh1.id,
      destinationLocationId: st1.id,
      items: [{ productId: a!.id, quantity: 30 }, { productId: b!.id, quantity: 10 }],
    });
    expect((await action(tr.id, 'approve')).status).toBe(200);
    expect(await stock(a!.id, wh1.id)).toEqual({ onHand: 100, reserved: 30 });
    expect((await action(tr.id, 'dispatch')).status).toBe(200);
    const rec = await receiveLines(tr.id, [
      { productId: a!.id, quantityReceived: 28, quantityDamaged: 1, quantityMissing: 1 },
      { productId: b!.id, quantityReceived: 10 },
    ]);
    expect(rec.status).toBe(200);

    // sale at ST1
    const customer = await post('/customers', { name: 'Jane Buyer' });
    const order = await post<{ id: string }>('/sales-orders', {
      customerId: customer.id,
      locationId: st1.id,
      items: [{ productId: a!.id, quantity: 5 }, { productId: b!.id, quantity: 2 }],
    });
    expect((await orderAction(order.id, 'confirm')).status).toBe(200);
    expect((await pay(order.id)).status).toBe(201);
    const fulfilled = await orderAction(order.id, 'fulfil');
    expect(fulfilled.status).toBe(200);
    expect(fulfilled.body.data.status).toBe('FULFILLED');

    // final availability
    expect(await stock(a!.id, wh1.id)).toEqual({ onHand: 70, reserved: 0 });
    expect(await stock(b!.id, wh1.id)).toEqual({ onHand: 40, reserved: 0 });
    expect(await stock(a!.id, st1.id)).toEqual({ onHand: 23, reserved: 0 });
    expect(await stock(b!.id, st1.id)).toEqual({ onHand: 8, reserved: 0 });
    expect(await stock(a!.id, st2.id)).toEqual({ onHand: 0, reserved: 0 });
    const availability = await get(`/inventory/availability?productId=${a!.id}&locationId=${st1.id}`);
    expect(availability.status).toBe(200);
    await assertLedgerInvariants();

    // reports reconcile
    const summary = await get('/reports/inventory-summary');
    expect(summary.body.data.totals).toEqual({ distinctProducts: 2, onHand: 141, reserved: 0, available: 141 });
    expect(pick(summary.body.data.groups, 'code', ['onHand'])).toEqual({ ST1: { onHand: 31 }, WH1: { onHand: 110 } });

    const valuation = await get('/reports/stock-valuation');
    expect(pick(valuation.body.data.groups, 'code', ['costValue', 'retailValue'])).toEqual({
      WH1: { costValue: '1040.00', retailValue: '1720.00' },
      ST1: { costValue: '316.00', retailValue: '524.00' },
    });
    expect(valuation.body.data.totals).toMatchObject({ costValue: '1356.00', retailValue: '2244.00', potentialMargin: '888.00' });

    const day = 86_400_000;
    const range = `from=${new Date(Date.now() - day).toISOString().slice(0, 10)}&to=${new Date(Date.now() + day).toISOString().slice(0, 10)}`;
    const sales = await get(`/reports/sales-summary?${range}`);
    expect(sales.body.data.totals).toMatchObject({ orderCount: 1, itemsSold: 7, revenue: '116.00' });
    expect(sales.body.data.topProducts.map((p: { quantity: number; revenue: string }) => [p.quantity, p.revenue])).toEqual([
      [5, '100.00'],
      [2, '16.00'],
    ]);

    const purchases = await get(`/reports/purchases?${range}`);
    expect(purchases.body.data.totals).toEqual({
      poCount: 1,
      cancelledCount: 0,
      orderedQuantity: 150,
      receivedQuantity: 150,
      outstandingQuantity: 0,
      orderedValue: '1450.00',
      receivedValue: '1450.00',
    });

    let closingTotal = 0;
    for (const product of [a!, b!]) {
      const movement = await get(`/reports/product-movement?productId=${product.id}`);
      for (const l of movement.body.data.locations as { openingBalance: number; inbound: number; outbound: number; closingBalance: number }[]) {
        expect(l.openingBalance + l.inbound - l.outbound).toBe(l.closingBalance);
      }
      closingTotal += movement.body.data.totals.closingBalance;
    }
    expect(closingTotal).toBe(summary.body.data.totals.onHand);
  });

  it('scenario 2: cancellations refund, release and leave stock untouched', async () => {
    const { products: [p] } = await catalogue([{ sku: 'CCC', unitPrice: '10.00', costPrice: '4.00' }]) as { products: { id: string }[] };
    const wh = await location('WH1', 'WAREHOUSE');
    const st = await location('ST1', 'STORE');
    await post('/inventory/receive', { productId: p!.id, locationId: st.id, quantity: 10 });
    await post('/inventory/receive', { productId: p!.id, locationId: wh.id, quantity: 10 });

    // paid order cancelled
    const order = await post<{ id: string }>('/sales-orders', { locationId: st.id, items: [{ productId: p!.id, quantity: 4 }] });
    await orderAction(order.id, 'confirm').expect(200);
    await pay(order.id).expect(201);
    expect(await stock(p!.id, st.id)).toEqual({ onHand: 10, reserved: 4 });
    const cancelled = await orderAction(order.id, 'cancel', { reason: 'changed mind' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.paymentStatus).toBe('REFUNDED');
    expect(cancelled.body.data.payments.map((x: { status: string }) => x.status)).toEqual(['SUCCESS', 'REFUNDED']);
    expect(await stock(p!.id, st.id)).toEqual({ onHand: 10, reserved: 0 });

    // approved transfer cancelled
    const tr = await post<{ id: string }>('/transfers', {
      sourceLocationId: wh.id,
      destinationLocationId: st.id,
      items: [{ productId: p!.id, quantity: 6 }],
    });
    await action(tr.id, 'approve').expect(200);
    expect(await stock(p!.id, wh.id)).toEqual({ onHand: 10, reserved: 6 });
    expect((await action(tr.id, 'cancel')).status).toBe(200);
    expect(await stock(p!.id, wh.id)).toEqual({ onHand: 10, reserved: 0 });
    expect((await action(tr.id, 'dispatch')).status).toBe(409);

    // PO cancelled before receipt
    const supplier = await post('/suppliers', { code: 'SUP1', name: 'Supplier One' });
    const po = await post<{ id: string; items: { id: string }[] }>('/purchase-orders', {
      supplierId: supplier.id,
      destinationLocationId: wh.id,
      items: [{ productId: p!.id, quantityOrdered: 50 }],
    });
    await post(`/purchase-orders/${po.id}/submit`, {}, 200);
    await post(`/purchase-orders/${po.id}/cancel`, {}, 200);
    const attempt = await receive(po.id, [{ purchaseOrderItemId: po.items[0]!.id, quantity: 5 }]);
    expect(attempt.status).toBe(409);
    expect(attempt.body.error.code).toBe('INVALID_STATE');
    expect(await stock(p!.id, wh.id)).toEqual({ onHand: 10, reserved: 0 });
    await assertLedgerInvariants();
  });

  it('scenario 3: contention for 10 units keeps every invariant', async () => {
    const { products: [p] } = await catalogue([{ sku: 'DDD', unitPrice: '10.00', costPrice: '4.00' }]) as { products: { id: string }[] };
    const wh = await location('WH1', 'WAREHOUSE');
    const dest = await location('ST1', 'STORE');
    await post('/inventory/receive', { productId: p!.id, locationId: wh.id, quantity: 10 });

    const orders: { id: string }[] = [];
    for (let i = 0; i < 8; i++) {
      orders.push(await post('/sales-orders', { locationId: wh.id, items: [{ productId: p!.id, quantity: 1 }] }));
    }
    const transfers: { id: string }[] = [];
    for (let i = 0; i < 7; i++) {
      transfers.push(
        await post('/transfers', { sourceLocationId: wh.id, destinationLocationId: dest.id, items: [{ productId: p!.id, quantity: 2 }] }),
      );
    }

    const results = await Promise.all([
      ...orders.map(async (o) => ({ kind: 'order' as const, id: o.id, res: await orderAction(o.id, 'confirm') })),
      ...transfers.map(async (t) => ({ kind: 'transfer' as const, id: t.id, res: await action(t.id, 'approve') })),
    ]);
    const ok = results.filter((r) => r.res.status === 200);
    const failed = results.filter((r) => r.res.status !== 200);
    expect(failed.length).toBeGreaterThan(0);
    for (const f of failed) expect([409]).toContain(f.res.status);

    const reservedExpected = ok.reduce((n, r) => n + (r.kind === 'order' ? 1 : 2), 0);
    expect(reservedExpected).toBeLessThanOrEqual(10);
    expect(await stock(p!.id, wh.id)).toEqual({ onHand: 10, reserved: reservedExpected });
    await assertLedgerInvariants();

    // settle everything that succeeded
    for (const r of ok) {
      if (r.kind === 'transfer') {
        expect((await action(r.id, 'dispatch')).status).toBe(200);
      } else {
        expect((await pay(r.id)).status).toBe(201);
        expect((await orderAction(r.id, 'fulfil')).status).toBe(200);
      }
    }
    expect(await stock(p!.id, wh.id)).toEqual({ onHand: 10 - reservedExpected, reserved: 0 });
    await assertLedgerInvariants();
  });
});
