import { Prisma } from '../../src/generated/prisma/client';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { inventoryRepository } from '../../src/modules/inventory/inventory.repository';
import { inventoryService } from '../../src/modules/inventory/inventory.service';
import { runInTransaction } from '../../src/shared/utils/transaction';
import { createBrand, createCategory, createLocation, createProduct } from '../helpers/factories';
import { truncateAll } from '../setup';

let categoryId: string;
let brandId: string;

beforeEach(async () => {
  await truncateAll();
  categoryId = (await createCategory()).id;
  brandId = (await createBrand()).id;
});

const mkProduct = async (reorderLevel = 0, name = 'Widget'): Promise<string> =>
  (await createProduct({ reorderLevel, name, categoryId, brandId })).id;

const mkLocation = async (code = 'ST-1'): Promise<string> => (await createLocation({ code })).id;

const receive = (productId: string, locationId: string, quantity: number) =>
  request(app).post('/api/v1/inventory/receive').send({ productId, locationId, quantity });
const adjust = (productId: string, locationId: string, quantityChange: number) =>
  request(app).post('/api/v1/inventory/adjust').send({ productId, locationId, quantityChange, reason: 'test' });

describe('receive and adjust', () => {
  it('receive creates the row and the ledger entry; second receive accumulates', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    const first = await receive(p, l, 5);
    expect(first.status).toBe(201);
    expect(first.body.data.balance).toEqual({ onHand: 5, reserved: 0, available: 5 });
    expect(first.body.data.transaction).toMatchObject({ type: 'RECEIPT', quantityChange: 5, balanceAfter: 5 });

    const second = await receive(p, l, 3);
    expect(second.body.data.balance.onHand).toBe(8);
    expect(await prisma.inventory.count()).toBe(1);
    const txs = await prisma.inventoryTransaction.findMany({ orderBy: { createdAt: 'asc' } });
    expect(txs.map((t) => t.balanceAfter)).toEqual([5, 8]);
  });

  it('validates quantity bounds', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    expect((await receive(p, l, 0)).status).toBe(400);
    expect((await receive(p, l, 1_000_001)).status).toBe(400);
    expect((await receive(p, l, 1.5)).status).toBe(400);
    expect((await adjust(p, l, 0)).status).toBe(400);
    const noReason = await request(app).post('/api/v1/inventory/adjust').send({ productId: p, locationId: l, quantityChange: 1 });
    expect(noReason.status).toBe(400);
  });

  it('adjusts up and down', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 10).expect(201);
    const up = await adjust(p, l, 4);
    expect(up.body.data.transaction).toMatchObject({ type: 'ADJUSTMENT_IN', quantityChange: 4, balanceAfter: 14 });
    const down = await adjust(p, l, -6);
    expect(down.body.data.transaction).toMatchObject({ type: 'ADJUSTMENT_OUT', quantityChange: -6, balanceAfter: 8, reason: 'test' });
  });

  it('rejects adjusting below zero (also when no row exists)', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    const none = await adjust(p, l, -1);
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe('INSUFFICIENT_STOCK');
    await receive(p, l, 2).expect(201);
    const res = await adjust(p, l, -3);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ requested: 3, available: 2 });
    expect(await prisma.inventoryTransaction.count()).toBe(1);
  });

  it('rejects adjusting below reserved quantity', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 10).expect(201);
    await prisma.inventory.updateMany({ data: { quantityReserved: 8 } });
    const res = await adjust(p, l, -3);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ requested: 3, available: 2 });
    expect((await adjust(p, l, -2)).status).toBe(201);
  });

  it('blocks deactivating a location that holds stock, and allows it once stock is zero', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 5).expect(201);

    const blocked = await request(app).patch(`/api/v1/locations/${l}/deactivate`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('LOCATION_HAS_STOCK');
    expect(blocked.body.error.details).toEqual({ onHand: 5, reserved: 0 });
    expect((await prisma.location.findUniqueOrThrow({ where: { id: l } })).isActive).toBe(true);

    await adjust(p, l, -5).expect(201);
    const ok = await request(app).patch(`/api/v1/locations/${l}/deactivate`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.isActive).toBe(false);
  });

  it('rejects inactive and missing product/location', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await request(app).delete(`/api/v1/products/${p}`).expect(200);
    const inactiveProduct = await receive(p, l, 1);
    expect(inactiveProduct.status).toBe(409);
    expect(inactiveProduct.body.error.code).toBe('PRODUCT_INACTIVE');

    const p2 = await mkProduct();
    await request(app).patch(`/api/v1/locations/${l}/deactivate`).expect(200);
    expect((await receive(p2, l, 1)).body.error.code).toBe('LOCATION_INACTIVE');

    const ghost = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';
    expect((await receive(ghost, l, 1)).status).toBe(404);
    expect(await prisma.inventoryTransaction.count()).toBe(0);
  });
});

describe('availability, history, location inventory', () => {
  it('computes availability, with zeros for a missing row and a per-location breakdown', async () => {
    const p = await mkProduct();
    const a = await mkLocation('LA');
    const b = await mkLocation('LB');
    const empty = await request(app).get(`/api/v1/inventory/availability?productId=${p}&locationId=${a}`);
    expect(empty.status).toBe(200);
    expect(empty.body.data).toMatchObject({ onHand: 0, reserved: 0, available: 0 });

    await receive(p, a, 10).expect(201);
    await receive(p, b, 5).expect(201);
    await prisma.inventory.updateMany({ where: { locationId: a }, data: { quantityReserved: 4 } });

    const one = await request(app).get(`/api/v1/inventory/availability?productId=${p}&locationId=${a}`);
    expect(one.body.data).toMatchObject({ onHand: 10, reserved: 4, available: 6 });

    const all = await request(app).get(`/api/v1/inventory/availability?productId=${p}`);
    expect(all.body.data).toMatchObject({ onHand: 15, reserved: 4, available: 11 });
    expect(all.body.data.locations.map((x: { code: string; available: number }) => [x.code, x.available])).toEqual([
      ['LA', 6],
      ['LB', 5],
    ]);
  });

  it('filters and paginates history, newest first', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 5).expect(201);
    await adjust(p, l, -2).expect(201);
    await adjust(p, l, 1).expect(201);

    const all = await request(app).get(`/api/v1/inventory/history?productId=${p}&locationId=${l}`);
    expect(all.body.meta).toEqual({ page: 1, limit: 20, total: 3 });
    expect(all.body.data.map((t: { balanceAfter: number }) => t.balanceAfter)).toEqual([4, 3, 5]);

    const paged = await request(app).get('/api/v1/inventory/history?limit=2&page=2');
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.meta.total).toBe(3);

    expect((await request(app).get('/api/v1/inventory/history?type=ADJUSTMENT_OUT')).body.meta.total).toBe(1);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect((await request(app).get(`/api/v1/inventory/history?from=${future}`)).body.meta.total).toBe(0);
    expect((await request(app).get(`/api/v1/inventory/history?to=${future}`)).body.meta.total).toBe(3);
    expect((await request(app).get('/api/v1/inventory/history?type=NOPE')).status).toBe(400);
  });

  it('lists inventory at a location with lowStockOnly and search; 404 for unknown location', async () => {
    const l = await mkLocation();
    const low = await mkProduct(5, 'Low Item');
    const ok = await mkProduct(0, 'Fine Item');
    await receive(low, l, 3).expect(201);
    await receive(ok, l, 10).expect(201);

    const all = await request(app).get(`/api/v1/locations/${l}/inventory`);
    expect(all.body.meta.total).toBe(2);
    expect(all.body.data[0]).toMatchObject({ name: 'Fine Item', onHand: 10, reserved: 0, available: 10 });

    const lowOnly = await request(app).get(`/api/v1/locations/${l}/inventory?lowStockOnly=true`);
    expect(lowOnly.body.data.map((x: { name: string }) => x.name)).toEqual(['Low Item']);
    expect(lowOnly.body.data[0]).toMatchObject({ available: 3, reorderLevel: 5 });

    const search = await request(app).get(`/api/v1/locations/${l}/inventory?search=fine`);
    expect(search.body.meta.total).toBe(1);

    await createProduct({ name: '100% Cotton', categoryId, brandId }).then((x) => receive(x.id, l, 1).expect(201));
    await createProduct({ name: 'Plain Shirt', categoryId, brandId }).then((x) => receive(x.id, l, 1).expect(201));
    const literal = await request(app).get(`/api/v1/locations/${l}/inventory?search=${encodeURIComponent('%')}`);
    expect(literal.body.data.map((x: { name: string }) => x.name)).toEqual(['100% Cotton']);

    const missing = await request(app).get('/api/v1/locations/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d/inventory');
    expect(missing.status).toBe(404);
  });
});

describe('concurrency and integrity', () => {
  it('25 parallel -1 adjustments against stock of 10: exactly 10 succeed', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 10).expect(201);

    const results = await Promise.all(Array.from({ length: 25 }, () => adjust(p, l, -1)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(statuses.filter((s) => s === 409)).toHaveLength(15);

    const inv = await prisma.inventory.findFirstOrThrow();
    expect(inv.quantityOnHand).toBe(0);
    const sum = await prisma.inventoryTransaction.aggregate({ _sum: { quantityChange: true } });
    expect(sum._sum.quantityChange).toBe(inv.quantityOnHand);
  });

  it('keeps history ordering stable across 50 rapid receives and hides seq', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    for (let i = 0; i < 50; i++) await receive(p, l, 1).expect(201);

    const res = await request(app).get(`/api/v1/inventory/history?productId=${p}&limit=100`);
    expect(res.body.meta.total).toBe(50);
    const balances = res.body.data.map((t: { balanceAfter: number }) => t.balanceAfter);
    expect(balances).toEqual(Array.from({ length: 50 }, (_, i) => 50 - i));
    expect(res.body.data[0].seq).toBeUndefined();
  });

  it('20 parallel receives of +1 produce 20 and 20 ledger rows', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    const results = await Promise.all(Array.from({ length: 20 }, () => receive(p, l, 1)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect((await prisma.inventory.findFirstOrThrow()).quantityOnHand).toBe(20);
    expect(await prisma.inventory.count()).toBe(1);
    expect(await prisma.inventoryTransaction.count()).toBe(20);
  });

  it('rolls back balance and ledger together when the transaction fails after the update', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 10).expect(201);

    await expect(
      runInTransaction(async (tx) => {
        await inventoryService.applyMovement(tx, { productId: p, locationId: l, type: 'ADJUSTMENT_IN', quantity: 5 });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    await expect(
      runInTransaction(async (tx) => {
        await inventoryRepository.increaseOnHand(tx, p, l, 7, new Prisma.Decimal('1')); // balance updated, ledger row not yet written
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect((await prisma.inventory.findFirstOrThrow()).quantityOnHand).toBe(10);
    expect(await prisma.inventoryTransaction.count()).toBe(1);
  });

  it('the database itself rejects negative or over-reserved balances', async () => {
    const p = await mkProduct();
    const l = await mkLocation();
    await receive(p, l, 5).expect(201);
    await expect(prisma.$executeRaw`UPDATE "Inventory" SET "quantityOnHand" = -1`).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE "Inventory" SET "quantityReserved" = 6`).rejects.toThrow();
    expect((await prisma.inventory.findFirstOrThrow()).quantityOnHand).toBe(5);
  });
});
