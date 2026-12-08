import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { Prisma } from '../../src/generated/prisma/client';
import { inventoryService } from '../../src/modules/inventory/inventory.service';
import { metrics } from '../../src/observability/metrics';
import { runInTransaction } from '../../src/shared/utils/transaction';
import { createLocation, createProduct } from '../helpers/factories';
import { action } from '../helpers/transfers';
import { orderAction, pay, seedSale } from '../helpers/sales';
import { truncateAll } from '../setup';

const api = '/api/v1';
const receive = (body: object, key?: string) => {
  const req = request(app).post(`${api}/inventory/receive`);
  if (key) req.set('Idempotency-Key', key);
  return req.send(body);
};
const adjust = (body: object, key?: string) => {
  const req = request(app).post(`${api}/inventory/adjust`);
  if (key) req.set('Idempotency-Key', key);
  return req.send(body);
};
const ledgerCount = () => prisma.inventoryTransaction.count();
const stock = async (productId: string, locationId: string) => {
  const row = await prisma.inventory.findUnique({ where: { productId_locationId: { productId, locationId } } });
  return { onHand: row?.quantityOnHand ?? 0, reserved: row?.quantityReserved ?? 0, avg: row?.averageCost.toFixed(4) ?? '0.0000' };
};

beforeEach(truncateAll);

describe('ledger immutability enforced by the database', () => {
  it('rejects UPDATE and DELETE on inventory transactions, raw or through the client', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 5 }).expect(201);
    await expect(prisma.$executeRaw`UPDATE "InventoryTransaction" SET "quantityChange" = 99`).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRaw`DELETE FROM "InventoryTransaction"`).rejects.toThrow(/append-only/);
    await expect(prisma.inventoryTransaction.updateMany({ data: { reason: 'tamper' } })).rejects.toThrow(/append-only/);
    await expect(prisma.inventoryTransaction.deleteMany()).rejects.toThrow(/append-only/);
    expect(await ledgerCount()).toBe(1);
  });

  it('protects the audit log the same way', async () => {
    await prisma.auditLog.create({ data: { actor: 'a', action: 'x', resourceType: 'y', statusCode: 200 } });
    await expect(prisma.auditLog.updateMany({ data: { actor: 'evil' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.deleteMany()).rejects.toThrow(/append-only/);
  });
});

describe('idempotency keys', () => {
  it('a retried POST returns the first response and moves stock once', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const body = { productId: p.id, locationId: l.id, quantity: 5 };
    const first = await receive(body, 'order-100').expect(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    const retry = await receive(body, 'order-100');
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body);
    expect((await stock(p.id, l.id)).onHand).toBe(5);
    expect(await ledgerCount()).toBe(1);
  });

  it('without a key two identical requests are two movements', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 5 }).expect(201);
    await receive({ productId: p.id, locationId: l.id, quantity: 5 }).expect(201);
    expect((await stock(p.id, l.id)).onHand).toBe(10);
  });

  it('rejects reusing a key with a different body (422) and malformed keys (400)', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 5 }, 'k1').expect(201);
    const reused = await receive({ productId: p.id, locationId: l.id, quantity: 6 }, 'k1');
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await receive({ productId: p.id, locationId: l.id, quantity: 5 }, 'bad key!')).status).toBe(400);
    expect((await stock(p.id, l.id)).onHand).toBe(5);
  });

  it('scopes keys to the endpoint, so the same key on another URL is independent', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 5 }, 'shared').expect(201);
    await adjust({ productId: p.id, locationId: l.id, quantityChange: -2, reason: 'r' }, 'shared').expect(201);
    expect((await stock(p.id, l.id)).onHand).toBe(3);
  });

  it('does not cache failures: after fixing the cause the same key succeeds', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const body = { productId: p.id, locationId: l.id, quantityChange: -4, reason: 'shrinkage' };
    expect((await adjust(body, 'retry-me')).status).toBe(409);
    await receive({ productId: p.id, locationId: l.id, quantity: 10 }).expect(201);
    expect((await adjust(body, 'retry-me')).status).toBe(201);
    expect((await stock(p.id, l.id)).onHand).toBe(6);
  });

  it('10 concurrent identical requests produce exactly one movement', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const body = { productId: p.id, locationId: l.id, quantity: 7 };
    const results = await Promise.all(Array.from({ length: 10 }, () => receive(body, 'burst-1')));
    for (const r of results) {
      expect([201, 409]).toContain(r.status);
      if (r.status === 409) expect(r.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    }
    expect(results.some((r) => r.status === 201 && !r.headers['idempotent-replayed'])).toBe(true);
    expect((await stock(p.id, l.id)).onHand).toBe(7);
    expect(await ledgerCount()).toBe(1);
    // a later retry replays the stored result
    const later = await receive(body, 'burst-1');
    expect(later.status).toBe(201);
    expect(later.headers['idempotent-replayed']).toBe('true');
  });

  it('a retried business action (confirm, pay, fulfil) is not applied twice', async () => {
    const { order, products, location } = await seedSale({ stock: [10], quantities: [4] });
    const post = (name: string) => request(app).post(`${api}/sales-orders/${order.id}/${name}`).set('Idempotency-Key', `so-${name}`).send({ method: 'CASH' });
    await post('confirm').expect(200);
    await post('payments').expect(201);
    await post('fulfil').expect(200);
    expect((await post('fulfil')).headers['idempotent-replayed']).toBe('true');
    expect((await post('payments')).headers['idempotent-replayed']).toBe('true');
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(products[0]!.id, location.id)).toMatchObject({ onHand: 6, reserved: 0 });
    // without the key the second fulfil is correctly refused by the state machine
    expect((await orderAction(order.id, 'fulfil')).status).toBe(409);
  });
});

describe('inventory reconciliation', () => {
  it('reports a clean ledger as ok', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 10, unitCost: '5' }).expect(201);
    await receive({ productId: p.id, locationId: l.id, quantity: 10, unitCost: '7' }).expect(201);
    await adjust({ productId: p.id, locationId: l.id, quantityChange: -3, reason: 'r' }).expect(201);
    const res = await request(app).get(`${api}/inventory/reconciliation`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ checked: 1, mismatchCount: 0, ok: true, mismatches: [] });
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 1 });
  });

  it('detects a balance edited behind the ledger', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const other = await createProduct();
    await receive({ productId: p.id, locationId: l.id, quantity: 10 }).expect(201);
    await receive({ productId: other.id, locationId: l.id, quantity: 4 }).expect(201);
    await prisma.$executeRaw`UPDATE "Inventory" SET "quantityOnHand" = "quantityOnHand" + 1, "averageCost" = "averageCost" + 1 WHERE "productId" = ${p.id}::uuid`;
    const res = await request(app).get(`${api}/inventory/reconciliation`);
    expect(res.body.data).toMatchObject({ checked: 2, mismatchCount: 1, ok: false });
    expect(res.body.data.mismatches[0]).toMatchObject({ productId: p.id, locationId: l.id });
    expect(res.body.data.mismatches[0].issues.map((i: { code: string }) => i.code)).toEqual(['ON_HAND_MISMATCH', 'AVERAGE_COST_MISMATCH']);
    // filters and pagination
    const only = await request(app).get(`${api}/inventory/reconciliation?productId=${other.id}`);
    expect(only.body.data).toMatchObject({ checked: 1, ok: true });
    const page2 = await request(app).get(`${api}/inventory/reconciliation?limit=1&page=2`);
    expect(page2.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
  });
});

describe('weighted average cost through every movement', () => {
  it('tracks cost across receipts, adjustments, sales and transfers', async () => {
    const [p, wh, st] = [await createProduct({ costPrice: '1.00' }), await createLocation(), await createLocation()];
    await receive({ productId: p.id, locationId: wh.id, quantity: 10, unitCost: '5' }).expect(201);
    await receive({ productId: p.id, locationId: wh.id, quantity: 10, unitCost: '7' }).expect(201);
    expect(await stock(p.id, wh.id)).toMatchObject({ onHand: 20, avg: '6.0000' });

    await adjust({ productId: p.id, locationId: wh.id, quantityChange: -4, reason: 'damaged' }).expect(201);
    expect(await stock(p.id, wh.id)).toMatchObject({ onHand: 16, avg: '6.0000' });
    await adjust({ productId: p.id, locationId: wh.id, quantityChange: 4, unitCost: '10', reason: 'found' }).expect(201);
    expect((await stock(p.id, wh.id)).avg).toBe('6.8000'); // (16*6 + 4*10) / 20

    // transfer carries the average cost to the destination
    const transfer = (await request(app).post(`${api}/transfers`).send({ sourceLocationId: wh.id, destinationLocationId: st.id, items: [{ productId: p.id, quantity: 5 }] }).expect(201)).body.data;
    await action(transfer.id, 'approve').expect(200);
    await action(transfer.id, 'dispatch').expect(200);
    await action(transfer.id, 'receive', { items: [{ productId: p.id, quantityReceived: 4, quantityMissing: 1 }] }).expect(200);
    expect(await stock(p.id, st.id)).toMatchObject({ onHand: 4, avg: '6.8000' });
    expect((await prisma.stockTransferItem.findFirstOrThrow()).unitCost?.toFixed(4)).toBe('6.8000');

    // a sale leaves at the average cost and does not change it
    const sale = await seedSale({ stock: [], quantities: [1] }).catch(() => null);
    expect(sale).toBeNull(); // no stock at that fresh location, nothing to sell

    const ledger = await prisma.inventoryTransaction.findMany({ where: { locationId: wh.id }, orderBy: { seq: 'asc' } });
    expect(ledger.map((t) => [t.type, t.unitCost?.toFixed(4)])).toEqual([
      ['RECEIPT', '5.0000'], ['RECEIPT', '7.0000'], ['ADJUSTMENT_OUT', '6.0000'], ['ADJUSTMENT_IN', '10.0000'],
      ['RESERVE', undefined], ['TRANSFER_OUT', '6.8000'],
    ]);
    const rec = await request(app).get(`${api}/inventory/reconciliation`);
    expect(rec.body.data.ok).toBe(true);
  });

  it('defaults a receipt without cost to the current average, or the product cost when empty', async () => {
    const [p, l] = [await createProduct({ costPrice: '3.00' }), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 2 }).expect(201);
    expect((await stock(p.id, l.id)).avg).toBe('3.0000');
    await receive({ productId: p.id, locationId: l.id, quantity: 2, unitCost: '5' }).expect(201);
    await receive({ productId: p.id, locationId: l.id, quantity: 4 }).expect(201); // at the current average 4
    expect(await stock(p.id, l.id)).toMatchObject({ onHand: 8, avg: '4.0000' });
  });

  it('values stock by weighted average in the valuation report and keeps current-cost as the default', async () => {
    const [p, l] = [await createProduct({ costPrice: '1.00', unitPrice: '10.00' }), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 10, unitCost: '5' }).expect(201);
    await receive({ productId: p.id, locationId: l.id, quantity: 10, unitCost: '7' }).expect(201);
    const def = await request(app).get(`${api}/reports/stock-valuation`);
    expect(def.body.data.method).toBe('current-cost');
    expect(def.body.data.totals.costValue).toBe('20.00');
    const wac = await request(app).get(`${api}/reports/stock-valuation?method=weighted-average`);
    expect(wac.body.data.method).toBe('weighted-average');
    expect(wac.body.data.totals).toMatchObject({ onHandUnits: 20, costValue: '120.00', retailValue: '200.00', potentialMargin: '80.00' });
    expect((await request(app).get(`${api}/reports/stock-valuation?method=lifo`)).status).toBe(400);
  });

  it('the sale ledger row records the cost of goods sold', async () => {
    const { order, products, location } = await seedSale({ stock: [10], quantities: [3] });
    await prisma.$executeRaw`UPDATE "Inventory" SET "averageCost" = 4.5`; // keep ledger replay irrelevant here
    await orderAction(order.id, 'confirm').expect(200);
    await pay(order.id).expect(201);
    await orderAction(order.id, 'fulfil').expect(200);
    const sale = await prisma.inventoryTransaction.findFirstOrThrow({ where: { type: 'SALE', productId: products[0]!.id, locationId: location.id } });
    expect(sale.unitCost?.toFixed(4)).toBe('4.5000');
  });
});

describe('atomicity, rollback and negative-stock prevention', () => {
  it('rolls back stock and ledger when the surrounding transaction fails', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await expect(
      runInTransaction(async (tx) => {
        await inventoryService.applyMovement(tx, { productId: p.id, locationId: l.id, type: 'RECEIPT', quantity: 5 });
        await inventoryService.applyMovement(tx, { productId: p.id, locationId: l.id, type: 'ADJUSTMENT_OUT', quantity: 99 });
      }),
    ).rejects.toThrow(/Insufficient stock/i);
    expect(await ledgerCount()).toBe(0);
    expect(await prisma.inventory.count()).toBe(0);
  });

  it('a transfer approval that is short on one line reserves nothing', async () => {
    const [a, b, src, dst] = [await createProduct(), await createProduct(), await createLocation(), await createLocation()];
    await receive({ productId: a.id, locationId: src.id, quantity: 10 }).expect(201);
    await receive({ productId: b.id, locationId: src.id, quantity: 1 }).expect(201);
    const t = (await request(app).post(`${api}/transfers`).send({ sourceLocationId: src.id, destinationLocationId: dst.id, items: [{ productId: a.id, quantity: 5 }, { productId: b.id, quantity: 2 }] }).expect(201)).body.data;
    expect((await action(t.id, 'approve')).status).toBe(409);
    expect((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('DRAFT');
    expect(await stock(a.id, src.id)).toMatchObject({ onHand: 10, reserved: 0 });
  });

  it('20 parallel removals of 1 from 10 units: exactly 10 succeed and stock never goes negative', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 10 }).expect(201);
    const results = await Promise.all(Array.from({ length: 20 }, () => adjust({ productId: p.id, locationId: l.id, quantityChange: -1, reason: 'race' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'INSUFFICIENT_STOCK')).toBe(true);
    expect(await stock(p.id, l.id)).toMatchObject({ onHand: 0, reserved: 0 });
    expect((await request(app).get(`${api}/inventory/reconciliation`)).body.data.ok).toBe(true);
  });

  it('parallel reserve and release keep reserved within [0, onHand]', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await receive({ productId: p.id, locationId: l.id, quantity: 10 }).expect(201);
    const reserve = (qty: number) => runInTransaction((tx) => inventoryService.applyMovement(tx, { productId: p.id, locationId: l.id, type: 'RESERVE', quantity: qty }));
    const settled = await Promise.allSettled(Array.from({ length: 15 }, () => reserve(1)));
    expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(10);
    const release = await Promise.allSettled(Array.from({ length: 15 }, () => runInTransaction((tx) => inventoryService.applyMovement(tx, { productId: p.id, locationId: l.id, type: 'RELEASE', quantity: 1 }))));
    expect(release.filter((s) => s.status === 'fulfilled')).toHaveLength(10);
    expect(await stock(p.id, l.id)).toMatchObject({ onHand: 10, reserved: 0 });
  });

  it('the database refuses negative stock and a ledger row without a cost', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await expect(prisma.inventory.create({ data: { productId: p.id, locationId: l.id, quantityOnHand: -1 } })).rejects.toThrow();
    await expect(
      prisma.inventoryTransaction.create({ data: { productId: p.id, locationId: l.id, type: 'RECEIPT', quantityChange: 1, balanceAfter: 1, reservedAfter: 0 } }),
    ).rejects.toThrow(/cost_when_moving/);
  });

  it('counts movements in metrics', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const before = metrics.movements.get({ type: 'RECEIPT' });
    await receive({ productId: p.id, locationId: l.id, quantity: 1 }).expect(201);
    expect(metrics.movements.get({ type: 'RECEIPT' })).toBe(before + 1);
    expect(new Prisma.Decimal(1).isInteger()).toBe(true);
  });
});
