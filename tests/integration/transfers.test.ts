import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createLocation, createProduct } from '../helpers/factories';
import { action, receiveLines, receiveStock, seedTransfer, stockOf } from '../helpers/transfers';
import { truncateAll } from '../setup';

const base = '/api/v1/transfers';
const ghost = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';

beforeEach(truncateAll);

const ledger = async (productId: string, locationId: string) =>
  (await prisma.inventoryTransaction.findMany({ where: { productId, locationId }, orderBy: { seq: 'asc' } })).map((t) => ({
    type: t.type,
    quantityChange: t.quantityChange,
    reservedChange: t.reservedChange,
    balanceAfter: t.balanceAfter,
    reservedAfter: t.reservedAfter,
    referenceType: t.referenceType,
  }));

async function snapshot(transferId: string) {
  const [inventory, ledgerCount, items, transfer] = await Promise.all([
    prisma.inventory.findMany({ orderBy: [{ locationId: 'asc' }, { productId: 'asc' }] }),
    prisma.inventoryTransaction.count(),
    prisma.stockTransferItem.findMany({ where: { transferId }, orderBy: { productId: 'asc' } }),
    prisma.stockTransfer.findUniqueOrThrow({ where: { id: transferId } }),
  ]);
  return {
    inventory: inventory.map((i) => [i.locationId, i.productId, i.quantityOnHand, i.quantityReserved]),
    ledgerCount,
    items: items.map((i) => [i.quantityDispatched, i.quantityReceived, i.quantityDamaged, i.quantityMissing]),
    status: transfer.status,
  };
}

describe('transfer lifecycle', () => {
  it('create -> approve -> dispatch -> partial receive -> final receive with damaged and missing', async () => {
    const { source, destination, products, transfer } = await seedTransfer({ stock: [10], quantities: [6] });
    const p = products[0]!;
    expect(transfer.transferNumber).toMatch(/^TR-\d{4}-000001$/);

    const approved = await action(transfer.id, 'approve');
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('APPROVED');
    expect(approved.body.data.approvedAt).toBeTruthy();
    expect(await stockOf(p.id, source.id)).toEqual({ onHand: 10, reserved: 6 });
    const availability = await request(app).get(`/api/v1/inventory/availability?productId=${p.id}&locationId=${source.id}`);
    expect(availability.body.data).toMatchObject({ onHand: 10, reserved: 6, available: 4 });

    const dispatched = await action(transfer.id, 'dispatch');
    expect(dispatched.status).toBe(200);
    expect(dispatched.body.data.status).toBe('DISPATCHED');
    expect(dispatched.body.data.items[0]).toMatchObject({ quantityRequested: 6, quantityDispatched: 6, unaccounted: 6 });
    expect(await stockOf(p.id, source.id)).toEqual({ onHand: 4, reserved: 0 });

    const partial = await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 3 }]);
    expect(partial.status).toBe(200);
    expect(partial.body.data.status).toBe('PARTIALLY_RECEIVED');
    expect(await stockOf(p.id, destination.id)).toEqual({ onHand: 3, reserved: 0 });

    const final = await receiveLines(transfer.id, [
      { productId: p.id, quantityReceived: 1, quantityDamaged: 1, quantityMissing: 1 },
    ]);
    expect(final.status).toBe(200);
    expect(final.body.data.status).toBe('RECEIVED');
    expect(final.body.data.completedAt).toBeTruthy();
    expect(final.body.data.items[0]).toMatchObject({
      quantityDispatched: 6,
      quantityReceived: 4,
      quantityDamaged: 1,
      quantityMissing: 1,
      unaccounted: 0,
    });
    expect(await stockOf(p.id, destination.id)).toEqual({ onHand: 4, reserved: 0 });

    const ref = 'STOCK_TRANSFER';
    expect(await ledger(p.id, source.id)).toEqual([
      { type: 'RECEIPT', quantityChange: 10, reservedChange: 0, balanceAfter: 10, reservedAfter: 0, referenceType: null },
      { type: 'RESERVE', quantityChange: 0, reservedChange: 6, balanceAfter: 10, reservedAfter: 6, referenceType: ref },
      { type: 'TRANSFER_OUT', quantityChange: -6, reservedChange: -6, balanceAfter: 4, reservedAfter: 0, referenceType: ref },
    ]);
    expect(await ledger(p.id, destination.id)).toEqual([
      { type: 'TRANSFER_IN', quantityChange: 3, reservedChange: 0, balanceAfter: 3, reservedAfter: 0, referenceType: ref },
      { type: 'TRANSFER_IN', quantityChange: 1, reservedChange: 0, balanceAfter: 4, reservedAfter: 0, referenceType: ref },
    ]);
    const refs = await prisma.inventoryTransaction.findMany({ where: { referenceType: ref } });
    expect(refs.every((t) => t.referenceId === transfer.id)).toBe(true);

    const sums = await prisma.inventoryTransaction.aggregate({ _sum: { quantityChange: true } });
    expect(sums._sum.quantityChange).toBe(10 - 2); // 10 received, 2 lost to damaged and missing
  });

  it('writes off the unaccounted remainder as missing and completes the transfer', async () => {
    const { destination, products, transfer } = await seedTransfer({ stock: [5], quantities: [5] });
    const p = products[0]!;
    await action(transfer.id, 'approve').expect(200);
    await action(transfer.id, 'dispatch').expect(200);
    await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 2 }]).expect(200);
    const res = await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 0, quantityMissing: 3 }]);
    expect(res.body.data.status).toBe('RECEIVED');
    expect(await stockOf(p.id, destination.id)).toEqual({ onHand: 2, reserved: 0 });
  });

  it('stays PARTIALLY_RECEIVED until every line is accounted for', async () => {
    const { products, transfer } = await seedTransfer({ stock: [4, 4], quantities: [2, 3] });
    await action(transfer.id, 'approve').expect(200);
    await action(transfer.id, 'dispatch').expect(200);
    const [a, b] = products;
    const r1 = await receiveLines(transfer.id, [
      { productId: a!.id, quantityReceived: 2 },
      { productId: b!.id, quantityReceived: 1 },
    ]);
    expect(r1.body.data.status).toBe('PARTIALLY_RECEIVED');
    const r2 = await receiveLines(transfer.id, [{ productId: b!.id, quantityReceived: 2 }]);
    expect(r2.body.data.status).toBe('RECEIVED');
  });
});

describe('transfer rules', () => {
  it('approve with insufficient stock returns 409 and leaves zero reservations', async () => {
    const { source, products, transfer } = await seedTransfer({ stock: [3], quantities: [5] });
    const res = await action(transfer.id, 'approve');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.details).toEqual({ requested: 5, available: 3 });
    expect(await stockOf(products[0]!.id, source.id)).toEqual({ onHand: 3, reserved: 0 });
    expect(await prisma.inventoryTransaction.count({ where: { type: 'RESERVE' } })).toBe(0);
    expect((await request(app).get(`${base}/${transfer.id}`)).body.data.status).toBe('DRAFT');
  });

  it('rejects a DRAFT with a required reason, and a rejected transfer is final', async () => {
    const { transfer } = await seedTransfer({ stock: [5], quantities: [2] });
    expect((await action(transfer.id, 'reject', {})).status).toBe(400);
    const res = await action(transfer.id, 'reject', { reason: 'not needed' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'REJECTED', rejectionReason: 'not needed' });
    expect((await action(transfer.id, 'approve')).status).toBe(409);
    expect((await action(transfer.id, 'cancel')).status).toBe(409);
  });

  it('cancels a DRAFT without touching stock', async () => {
    const { source, products, transfer } = await seedTransfer({ stock: [5], quantities: [2] });
    const res = await action(transfer.id, 'cancel', { reason: 'oops' });
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'oops' });
    expect(res.body.data.cancelledAt).toBeTruthy();
    expect(await stockOf(products[0]!.id, source.id)).toEqual({ onHand: 5, reserved: 0 });
    expect(await prisma.inventoryTransaction.count({ where: { type: { in: ['RESERVE', 'RELEASE'] } } })).toBe(0);
  });

  it('cancels an APPROVED transfer and releases every reservation', async () => {
    const { source, products, transfer } = await seedTransfer({ stock: [5, 5], quantities: [3, 2] });
    await action(transfer.id, 'approve').expect(200);
    for (const [i, p] of products.entries()) expect((await stockOf(p.id, source.id)).reserved).toBe([3, 2][i]);

    const res = await action(transfer.id, 'cancel');
    expect(res.body.data.status).toBe('CANCELLED');
    for (const p of products) expect(await stockOf(p.id, source.id)).toEqual({ onHand: 5, reserved: 0 });
    const releases = await prisma.inventoryTransaction.findMany({ where: { type: 'RELEASE' } });
    expect(releases.map((r) => r.reservedChange).sort()).toEqual([-3, -2].sort());
    expect(releases.every((r) => r.quantityChange === 0 && r.referenceId === transfer.id)).toBe(true);
  });

  it('cannot cancel after dispatch and rejects other invalid transitions with 409 INVALID_STATE', async () => {
    const { products, transfer } = await seedTransfer({ stock: [5], quantities: [2] });
    const p = products[0]!;
    const expectState = (res: request.Response) => {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    };
    expectState(await action(transfer.id, 'dispatch')); // DRAFT -> DISPATCHED
    expectState(await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 1 }])); // DRAFT receive
    await action(transfer.id, 'approve').expect(200);
    expectState(await action(transfer.id, 'approve')); // twice
    expectState(await action(transfer.id, 'reject', { reason: 'late' }));
    expectState(await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 1 }])); // not dispatched
    await action(transfer.id, 'dispatch').expect(200);
    expectState(await action(transfer.id, 'cancel'));
    expectState(await action(transfer.id, 'dispatch'));
    expect((await action(ghost, 'approve')).status).toBe(404);
  });

  it('validates creation: same location, duplicates, empty, inactive location or product', async () => {
    const a = await createLocation();
    const b = await createLocation();
    const p = await createProduct();
    const create = (body: object) => request(app).post(base).send(body);
    const ok = { sourceLocationId: a.id, destinationLocationId: b.id, items: [{ productId: p.id, quantity: 1 }] };

    const same = await create({ ...ok, destinationLocationId: a.id });
    expect(same.status).toBe(400);
    expect(same.body.error.details[0].field).toBe('destinationLocationId');
    expect((await create({ ...ok, items: [] })).status).toBe(400);
    expect((await create({ ...ok, items: [ok.items[0], ok.items[0]] })).status).toBe(400);
    expect((await create({ ...ok, items: [{ productId: p.id, quantity: 0 }] })).status).toBe(400);
    expect((await create({ ...ok, sourceLocationId: ghost })).status).toBe(400);

    await prisma.location.update({ where: { id: b.id }, data: { isActive: false } });
    expect((await create(ok)).body.error.details[0].field).toBe('destinationLocationId');
    await prisma.location.update({ where: { id: b.id }, data: { isActive: true } });
    await prisma.product.update({ where: { id: p.id }, data: { isActive: false } });
    expect((await create(ok)).body.error.details[0].field).toBe('items.0.productId');
    await prisma.product.update({ where: { id: p.id }, data: { isActive: true } });
    expect((await create(ok)).status).toBe(201); // no stock check at creation
  });

  it('rejects over-receipt with 409 OVER_RECEIPT and changes nothing', async () => {
    const { products, transfer } = await seedTransfer({ stock: [6], quantities: [6] });
    const p = products[0]!;
    await action(transfer.id, 'approve').expect(200);
    await action(transfer.id, 'dispatch').expect(200);
    await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 4, quantityDamaged: 1 }]).expect(200);
    const before = await snapshot(transfer.id);

    const res = await receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 1, quantityMissing: 1 }]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OVER_RECEIPT');
    expect(res.body.error.details).toEqual({ dispatched: 6, alreadyAccounted: 5, requested: 2 });
    expect(await snapshot(transfer.id)).toEqual(before);
  });

  it('rejects products outside the transfer and empty lines with 400', async () => {
    const { transfer } = await seedTransfer({ stock: [2], quantities: [2] });
    await action(transfer.id, 'approve').expect(200);
    await action(transfer.id, 'dispatch').expect(200);
    const other = await createProduct();
    expect((await receiveLines(transfer.id, [{ productId: other.id, quantityReceived: 1 }])).status).toBe(400);
    expect((await receiveLines(transfer.id, [{ productId: other.id, quantityReceived: 0 }])).status).toBe(400);
    expect((await receiveLines(transfer.id, [])).status).toBe(400);
  });

  it('lists and filters transfers', async () => {
    const one = await seedTransfer({ stock: [5], quantities: [1] });
    const two = await seedTransfer({ stock: [5], quantities: [1] });
    await action(two.transfer.id, 'approve').expect(200);

    expect((await request(app).get(base)).body.meta).toEqual({ page: 1, limit: 20, total: 2 });
    expect((await request(app).get(`${base}?status=APPROVED`)).body.data.map((t: { id: string }) => t.id)).toEqual([two.transfer.id]);
    expect((await request(app).get(`${base}?sourceLocationId=${one.source.id}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?destinationLocationId=${two.destination.id}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?productId=${one.products[0]!.id}`)).body.meta.total).toBe(1);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect((await request(app).get(`${base}?from=${future}`)).body.meta.total).toBe(0);
    expect((await request(app).get(`${base}?limit=1&page=2`)).body.data).toHaveLength(1);
    expect((await request(app).get(`${base}/${ghost}`)).status).toBe(404);
    expect((await request(app).get(`${base}?status=NOPE`)).status).toBe(400);
  });
});

describe('transfer concurrency and atomicity', () => {
  it('two transfers requesting 8 of 10 approved in parallel: exactly one succeeds', async () => {
    const source = await createLocation();
    const destination = await createLocation();
    const product = await createProduct();
    await receiveStock(product.id, source.id, 10);
    const make = async () =>
      (
        await request(app)
          .post(base)
          .send({
            sourceLocationId: source.id,
            destinationLocationId: destination.id,
            items: [{ productId: product.id, quantity: 8 }],
          })
          .expect(201)
      ).body.data.id as string;
    const [a, b] = [await make(), await make()];

    const results = await Promise.all([action(a, 'approve'), action(b, 'approve')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(product.id, source.id)).toEqual({ onHand: 10, reserved: 8 });
    const statuses = (await prisma.stockTransfer.findMany()).map((t) => t.status).sort();
    expect(statuses).toEqual(['APPROVED', 'DRAFT']);
  });

  it('dispatching the same transfer 5 times in parallel succeeds once and deducts stock once', async () => {
    const { source, destination, products, transfer } = await seedTransfer({ stock: [10], quantities: [8] });
    await action(transfer.id, 'approve').expect(200);
    const results = await Promise.all(Array.from({ length: 5 }, () => action(transfer.id, 'dispatch')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await stockOf(products[0]!.id, source.id)).toEqual({ onHand: 2, reserved: 0 });
    expect(await prisma.inventoryTransaction.count({ where: { type: 'TRANSFER_OUT' } })).toBe(1);
    expect(await stockOf(products[0]!.id, destination.id)).toEqual({ onHand: 0, reserved: 0 });
  });

  it('parallel receives that together exceed the dispatched quantity: only the allowed ones succeed', async () => {
    const { destination, products, transfer } = await seedTransfer({ stock: [5], quantities: [5] });
    const p = products[0]!;
    await action(transfer.id, 'approve').expect(200);
    await action(transfer.id, 'dispatch').expect(200);

    const results = await Promise.all(
      Array.from({ length: 4 }, () => receiveLines(transfer.id, [{ productId: p.id, quantityReceived: 2 }])),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    const failed = results.filter((r) => r.status === 409);
    expect(failed).toHaveLength(2);
    expect(failed.every((r) => r.body.error.code === 'OVER_RECEIPT')).toBe(true);
    expect(await stockOf(p.id, destination.id)).toEqual({ onHand: 4, reserved: 0 });
    expect(await prisma.inventoryTransaction.count({ where: { type: 'TRANSFER_IN' } })).toBe(2);
    expect((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).status).toBe('PARTIALLY_RECEIVED');
  });

  it('a 2-item approval where the second item lacks stock leaves the first unreserved', async () => {
    const source = await createLocation();
    const destination = await createLocation();
    const [first, second] = [await createProduct(), await createProduct()].sort((x, y) => x.id.localeCompare(y.id));
    await receiveStock(first!.id, source.id, 10); // sufficient, processed first
    await receiveStock(second!.id, source.id, 1); // short, processed second
    const created = await request(app)
      .post(base)
      .send({
        sourceLocationId: source.id,
        destinationLocationId: destination.id,
        items: [
          { productId: first!.id, quantity: 5 },
          { productId: second!.id, quantity: 3 },
        ],
      })
      .expect(201);
    const id = created.body.data.id as string;
    const before = await snapshot(id);

    const res = await action(id, 'approve');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(first!.id, source.id)).toEqual({ onHand: 10, reserved: 0 });
    expect(await stockOf(second!.id, source.id)).toEqual({ onHand: 1, reserved: 0 });
    expect(await snapshot(id)).toEqual(before);
    expect(before.status).toBe('DRAFT');
  });
});
