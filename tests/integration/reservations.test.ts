import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import type { InventoryTransactionType } from '../../src/generated/prisma/enums';
import { inventoryService } from '../../src/modules/inventory/inventory.service';
import { runInTransaction } from '../../src/shared/utils/transaction';
import { createLocation, createProduct } from '../helpers/factories';
import { truncateAll } from '../setup';

beforeEach(truncateAll);

async function seed(stock: number) {
  const product = await createProduct();
  const location = await createLocation();
  if (stock > 0) {
    await request(app)
      .post('/api/v1/inventory/receive')
      .send({ productId: product.id, locationId: location.id, quantity: stock })
      .expect(201);
  }
  const move = (type: InventoryTransactionType, quantity: number, consumeReserved?: boolean) =>
    runInTransaction((tx) =>
      inventoryService.applyMovement(tx, {
        productId: product.id,
        locationId: location.id,
        type,
        quantity,
        consumeReserved,
      }),
    );
  const row = () => prisma.inventory.findFirstOrThrow();
  return { product, location, move, row };
}

async function assertLedgerInvariants() {
  const inv = await prisma.inventory.findFirstOrThrow();
  const sums = await prisma.inventoryTransaction.aggregate({ _sum: { quantityChange: true, reservedChange: true } });
  expect(sums._sum.quantityChange).toBe(inv.quantityOnHand);
  expect(sums._sum.reservedChange).toBe(inv.quantityReserved);
}

describe('reservation movements', () => {
  it('RESERVE raises reserved, leaves on-hand, and writes a reserved-only ledger row', async () => {
    const { move, row } = await seed(10);
    const res = await move('RESERVE', 4);
    expect(res.balance).toEqual({ onHand: 10, reserved: 4, available: 6 });
    expect(res.transaction).toMatchObject({
      type: 'RESERVE',
      quantityChange: 0,
      reservedChange: 4,
      balanceAfter: 10,
      reservedAfter: 4,
    });
    expect(await row()).toMatchObject({ quantityOnHand: 10, quantityReserved: 4 });
  });

  it('RELEASE lowers reserved with a reserved-only ledger row', async () => {
    const { move, row } = await seed(10);
    await move('RESERVE', 4);
    const res = await move('RELEASE', 3);
    expect(res.transaction).toMatchObject({ type: 'RELEASE', quantityChange: 0, reservedChange: -3, reservedAfter: 1 });
    expect(await row()).toMatchObject({ quantityOnHand: 10, quantityReserved: 1 });
  });

  it('TRANSFER_OUT and SALE with consumeReserved lower on-hand and reserved together', async () => {
    const { move, row } = await seed(10);
    await move('RESERVE', 5);
    const out = await move('TRANSFER_OUT', 2, true);
    expect(out.transaction).toMatchObject({ quantityChange: -2, reservedChange: -2, balanceAfter: 8, reservedAfter: 3 });
    const sale = await move('SALE', 3, true);
    expect(sale.transaction).toMatchObject({ quantityChange: -3, reservedChange: -3, balanceAfter: 5, reservedAfter: 0 });
    expect(await row()).toMatchObject({ quantityOnHand: 5, quantityReserved: 0 });
    await assertLedgerInvariants();
  });

  it('keeps the old behaviour without consumeReserved (reserved stock stays untouchable)', async () => {
    const { move } = await seed(10);
    await move('RESERVE', 8);
    await expect(move('TRANSFER_OUT', 3)).rejects.toMatchObject({ statusCode: 409, code: 'INSUFFICIENT_STOCK' });
    const ok = await move('TRANSFER_OUT', 2);
    expect(ok.transaction).toMatchObject({ quantityChange: -2, reservedChange: 0 });
  });

  it('rejects reserving beyond available and releasing more than reserved', async () => {
    const { move, row } = await seed(10);
    await move('RESERVE', 7);
    await expect(move('RESERVE', 4)).rejects.toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      details: { requested: 4, available: 3 },
    });
    await expect(move('RELEASE', 8)).rejects.toMatchObject({
      statusCode: 409,
      code: 'INSUFFICIENT_RESERVATION',
      details: { requested: 8, reserved: 7 },
    });
    await expect(move('TRANSFER_OUT', 8, true)).rejects.toMatchObject({ code: 'INSUFFICIENT_RESERVATION' });
    expect(await row()).toMatchObject({ quantityOnHand: 10, quantityReserved: 7 });
    expect(await prisma.inventoryTransaction.count()).toBe(2);
  });

  it('rejects consumeReserved on other types, and reserving where no stock row exists', async () => {
    const { move } = await seed(5);
    await expect(move('RECEIPT', 1, true)).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    await expect(move('ADJUSTMENT_OUT', 1, true)).rejects.toMatchObject({ statusCode: 400 });
    const empty = await seed(0);
    await expect(empty.move('RESERVE', 1)).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });

  it('RELEASE works for inactive product and location, RESERVE does not', async () => {
    const { move, product, location, row } = await seed(10);
    await move('RESERVE', 4);
    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
    await prisma.location.update({ where: { id: location.id }, data: { isActive: false } });
    await expect(move('RESERVE', 1)).rejects.toMatchObject({ code: 'PRODUCT_INACTIVE' });
    await move('RELEASE', 4);
    expect((await row()).quantityReserved).toBe(0);
  });

  it('the database still rejects reserved above on-hand', async () => {
    const { move } = await seed(5);
    await move('RESERVE', 5);
    await expect(prisma.$executeRaw`UPDATE "Inventory" SET "quantityReserved" = 6`).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE "Inventory" SET "quantityOnHand" = 4`).rejects.toThrow();
    await expect(
      prisma.$executeRaw`INSERT INTO "InventoryTransaction" ("id","productId","locationId","type","quantityChange","reservedChange","balanceAfter","reservedAfter")
        SELECT gen_random_uuid(), "productId", "locationId", 'RESERVE', 0, 0, 5, 5 FROM "Inventory"`,
    ).rejects.toThrow();
  });

  it('keeps ledger sums equal to the balances across a mixed sequence, and exposes reservedChange in history', async () => {
    const { move, product } = await seed(20);
    await move('RESERVE', 6);
    await move('RELEASE', 2);
    await move('TRANSFER_OUT', 3, true);
    await move('ADJUSTMENT_IN', 4);
    await move('ADJUSTMENT_OUT', 1);
    await assertLedgerInvariants();

    const history = await request(app).get(`/api/v1/inventory/history?productId=${product.id}&limit=100`);
    expect(history.body.data.every((t: { reservedChange: unknown }) => typeof t.reservedChange === 'number')).toBe(true);
    expect(history.body.data.find((t: { type: string }) => t.type === 'RESERVE').reservedChange).toBe(6);
  });
});

describe('reservation concurrency', () => {
  it('25 parallel reserves of 1 against stock 10: exactly 10 succeed', async () => {
    const { move, row } = await seed(10);
    const results = await Promise.allSettled(Array.from({ length: 25 }, () => move('RESERVE', 1)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(15);
    expect(rejected.every((r) => (r.reason as { code: string }).code === 'INSUFFICIENT_STOCK')).toBe(true);
    expect(await row()).toMatchObject({ quantityOnHand: 10, quantityReserved: 10 });
    await assertLedgerInvariants();
  });

  it('10 parallel reserve-then-release pairs end with reserved 0', async () => {
    const { move, row } = await seed(10);
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        await move('RESERVE', 1);
        await move('RELEASE', 1);
      }),
    );
    expect(await row()).toMatchObject({ quantityOnHand: 10, quantityReserved: 0 });
    expect(await prisma.inventoryTransaction.count({ where: { type: 'RESERVE' } })).toBe(10);
    await assertLedgerInvariants();
  });
});
