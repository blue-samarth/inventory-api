import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createLocation, createProduct } from '../helpers/factories';
import { receiveStock, stockOf } from '../helpers/transfers';
import { truncateAll } from '../setup';

const api = '/api/v1';
const open = (body: object) => request(app).post(`${api}/stock-counts`).send(body);
const record = (id: string, items: { productId: string; countedQuantity: number }[]) => request(app).post(`${api}/stock-counts/${id}/counts`).send({ items });
const post = (id: string) => request(app).post(`${api}/stock-counts/${id}/post`);

beforeEach(truncateAll);

async function setup() {
  const [loc, a, b, c] = [await createLocation(), await createProduct(), await createProduct(), await createProduct()];
  await receiveStock(a.id, loc.id, 10);
  await receiveStock(b.id, loc.id, 5);
  await receiveStock(c.id, loc.id, 8);
  return { loc, a, b, c };
}

describe('stock counts', () => {
  it('snapshots the location, records counts and posts variances as adjustments', async () => {
    const { loc, a, b, c } = await setup();
    const created = await open({ locationId: loc.id, notes: 'Q4' }).expect(201);
    expect(created.body.data).toMatchObject({ status: 'OPEN', notes: 'Q4' });
    expect(created.body.data.countNumber).toMatch(/^CNT-\d{4}-\d{6}$/);
    expect(created.body.data.items.map((i: { systemQuantity: number }) => i.systemQuantity).sort((x: number, y: number) => x - y)).toEqual([5, 8, 10]);
    const id = created.body.data.id;

    // incomplete: refuses to post
    await record(id, [{ productId: a.id, countedQuantity: 7 }]).expect(200);
    const incomplete = await post(id);
    expect(incomplete.status).toBe(409);
    expect(incomplete.body.error.code).toBe('COUNT_INCOMPLETE');
    expect((await stockOf(a.id, loc.id)).onHand).toBe(10);

    // counts can be corrected until posted
    await record(id, [{ productId: a.id, countedQuantity: 7 }, { productId: b.id, countedQuantity: 5 }, { productId: c.id, countedQuantity: 11 }]).expect(200);
    const detail = (await request(app).get(`${api}/stock-counts/${id}`).expect(200)).body.data;
    expect(Object.fromEntries(detail.items.map((i: { productId: string; variance: number }) => [i.productId, i.variance]))).toEqual({ [a.id]: -3, [b.id]: 0, [c.id]: 3 });

    const posted = await post(id).expect(200);
    expect(posted.body.data.status).toBe('POSTED');
    expect((await stockOf(a.id, loc.id)).onHand).toBe(7);
    expect((await stockOf(b.id, loc.id)).onHand).toBe(5);
    expect((await stockOf(c.id, loc.id)).onHand).toBe(11);

    const ledger = await prisma.inventoryTransaction.findMany({ where: { referenceType: 'STOCK_COUNT', referenceId: id }, orderBy: { seq: 'asc' } });
    expect(ledger).toHaveLength(2); // zero variance writes nothing
    expect(ledger.map((t) => t.type).sort()).toEqual(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']);
    expect((await request(app).get(`${api}/inventory/reconciliation`)).body.data.ok).toBe(true);

    // posted counts are final
    expect((await post(id)).status).toBe(409);
    expect((await record(id, [{ productId: a.id, countedQuantity: 1 }])).status).toBe(409);
    expect((await request(app).post(`${api}/stock-counts/${id}/cancel`)).status).toBe(409);
  });

  it('counts a chosen subset, including products with no stock yet', async () => {
    const { loc, a } = await setup();
    const fresh = await createProduct();
    const created = await open({ locationId: loc.id, productIds: [a.id, fresh.id] }).expect(201);
    expect(created.body.data.items).toHaveLength(2);
    expect(created.body.data.items.find((i: { productId: string }) => i.productId === fresh.id).systemQuantity).toBe(0);
    await record(created.body.data.id, [{ productId: a.id, countedQuantity: 10 }, { productId: fresh.id, countedQuantity: 4 }]).expect(200);
    await post(created.body.data.id).expect(200);
    expect((await stockOf(fresh.id, loc.id)).onHand).toBe(4);
  });

  it('keeps movements that happened after the count was opened', async () => {
    const { loc, a } = await setup();
    const id = (await open({ locationId: loc.id, productIds: [a.id] }).expect(201)).body.data.id;
    await request(app).post(`${api}/inventory/adjust`).send({ productId: a.id, locationId: loc.id, quantityChange: -2, reason: 'sold meanwhile' }).expect(201); // 10 -> 8
    await record(id, [{ productId: a.id, countedQuantity: 9 }]).expect(200); // counted 1 fewer than the snapshot
    await post(id).expect(200);
    // counted 9 against a snapshot of 10 is a variance of -1, applied to the current 8: the earlier -2 is preserved
    expect((await stockOf(a.id, loc.id)).onHand).toBe(7);
  });

  it('refuses a shortfall that would cut into reserved stock and changes nothing', async () => {
    const { loc, a, b } = await setup();
    const id = (await open({ locationId: loc.id, productIds: [a.id, b.id] }).expect(201)).body.data.id;
    const sale = (await request(app).post(`${api}/sales-orders`).send({ locationId: loc.id, items: [{ productId: b.id, quantity: 5 }] }).expect(201)).body.data;
    expect(sale.id).toBeDefined(); // all 5 of b are reserved
    await record(id, [{ productId: a.id, countedQuantity: 6 }, { productId: b.id, countedQuantity: 3 }]).expect(200);
    const res = await post(id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await prisma.stockCount.findUniqueOrThrow({ where: { id } })).status).toBe('OPEN');
    expect((await stockOf(a.id, loc.id)).onHand).toBe(10);
  });

  it('cancels an open count, validates input and filters the list', async () => {
    const { loc, a } = await setup();
    const id = (await open({ locationId: loc.id }).expect(201)).body.data.id;
    expect((await record(id, [{ productId: '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d', countedQuantity: 1 }])).status).toBe(400);
    expect((await request(app).post(`${api}/stock-counts/${id}/cancel`)).body.data.status).toBe('CANCELLED');
    expect((await post(id)).status).toBe(409);
    expect((await open({ locationId: (await createLocation()).id })).body.error.code).toBe('EMPTY_COUNT');
    expect((await open({ locationId: loc.id, productIds: ['3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d'] })).status).toBe(400);
    expect((await open({ locationId: '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d' })).status).toBe(400);
    expect((await request(app).get(`${api}/stock-counts/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d`)).status).toBe(404);
    const list = await request(app).get(`${api}/stock-counts?status=CANCELLED&locationId=${loc.id}`).expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(a.id).toBeDefined();
  });

  it('posting concurrently adjusts stock only once', async () => {
    const { loc, a } = await setup();
    const id = (await open({ locationId: loc.id, productIds: [a.id] }).expect(201)).body.data.id;
    await record(id, [{ productId: a.id, countedQuantity: 4 }]).expect(200);
    const results = await Promise.all(Array.from({ length: 5 }, () => post(id)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await stockOf(a.id, loc.id)).onHand).toBe(4);
  });
});
