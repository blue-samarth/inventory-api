import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { receive, seedPurchaseOrder } from '../helpers/procurement';
import { truncateAll } from '../setup';

const base = '/api/v1/purchase-orders';

beforeEach(truncateAll);

async function snapshot(poId: string) {
  const [inventory, ledger, receipts, receiptItems, items, po] = await Promise.all([
    prisma.inventory.findMany({ orderBy: { productId: 'asc' } }),
    prisma.inventoryTransaction.count(),
    prisma.goodsReceipt.count(),
    prisma.goodsReceiptItem.count(),
    prisma.purchaseOrderItem.findMany({ where: { purchaseOrderId: poId }, orderBy: { id: 'asc' } }),
    prisma.purchaseOrder.findUniqueOrThrow({ where: { id: poId } }),
  ]);
  return {
    inventory: inventory.map((i) => [i.productId, i.quantityOnHand]),
    ledger,
    receipts,
    receiptItems,
    received: items.map((i) => i.quantityReceived),
    status: po.status,
  };
}

describe('goods receipts', () => {
  it('partial receipt adds stock and ledger rows; the second completes the PO', async () => {
    const { po, products, itemIds, location } = await seedPurchaseOrder({ quantities: [10], submit: true });

    const first = await receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 4 }], 'dock 1');
    expect(first.status).toBe(201);
    expect(first.body.data.receipt.receiptNumber).toMatch(/^GR-\d{4}-000001$/);
    expect(first.body.data.receipt.locationId).toBe(location.id);
    expect(first.body.data.purchaseOrder.status).toBe('PARTIALLY_RECEIVED');

    const stock = await prisma.inventory.findFirstOrThrow({ where: { productId: products[0]!.id, locationId: location.id } });
    expect(stock.quantityOnHand).toBe(4);
    const ledger = await prisma.inventoryTransaction.findFirstOrThrow();
    expect(ledger).toMatchObject({
      type: 'RECEIPT',
      quantityChange: 4,
      balanceAfter: 4,
      referenceType: 'GOODS_RECEIPT',
      referenceId: first.body.data.receipt.id,
      reason: `PO ${po.poNumber}`,
    });

    const second = await receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 6 }]);
    expect(second.status).toBe(201);
    expect(second.body.data.purchaseOrder.status).toBe('RECEIVED');
    expect(second.body.data.receipt.receiptNumber).toMatch(/-000002$/);
    expect((await prisma.inventory.findFirstOrThrow()).quantityOnHand).toBe(10);
    expect(await prisma.inventoryTransaction.count()).toBe(2);

    const byId = await request(app).get(`/api/v1/goods-receipts/${first.body.data.receipt.id}`);
    expect(byId.status).toBe(200);
    expect(byId.body.data.items[0]).toMatchObject({ quantityReceived: 4 });
    expect(byId.body.data.purchaseOrder.poNumber).toBe(po.poNumber);

    const list = await request(app).get(`${base}/${po.id}/receipts`);
    expect(list.body.meta.total).toBe(2);
    expect((await request(app).get(`${base}/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d/receipts`)).status).toBe(404);
    expect((await request(app).get('/api/v1/goods-receipts/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d')).status).toBe(404);
  });

  it('handles multi-item receipts and keeps PARTIALLY_RECEIVED until every line is complete', async () => {
    const { po, itemIds } = await seedPurchaseOrder({ quantities: [2, 3], submit: true });
    const r1 = await receive(po.id, [
      { purchaseOrderItemId: itemIds[0]!, quantity: 2 },
      { purchaseOrderItemId: itemIds[1]!, quantity: 1 },
    ]);
    expect(r1.body.data.purchaseOrder.status).toBe('PARTIALLY_RECEIVED');
    const r2 = await receive(po.id, [{ purchaseOrderItemId: itemIds[1]!, quantity: 2 }]);
    expect(r2.body.data.purchaseOrder.status).toBe('RECEIVED');
  });

  it('rejects over-receipt with 409 OVER_RECEIPT and changes nothing', async () => {
    const { po, itemIds } = await seedPurchaseOrder({ quantities: [5], submit: true });
    await receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 3 }]).expect(201);
    const before = await snapshot(po.id);

    const res = await receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 3 }]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OVER_RECEIPT');
    expect(res.body.error.details).toEqual({ ordered: 5, alreadyReceived: 3, requested: 3 });
    expect(await snapshot(po.id)).toEqual(before);
  });

  it('rolls back an earlier line when a later line over-receives', async () => {
    const { po, itemIds } = await seedPurchaseOrder({ quantities: [2, 2], submit: true });
    const before = await snapshot(po.id);
    const res = await receive(po.id, [
      { purchaseOrderItemId: itemIds[0]!, quantity: 1 },
      { purchaseOrderItemId: itemIds[1]!, quantity: 99 },
    ]);
    expect(res.status).toBe(409);
    expect(await snapshot(po.id)).toEqual(before);
  });

  it('rejects receipts on DRAFT, CANCELLED and CLOSED orders', async () => {
    const draft = await seedPurchaseOrder({ quantities: [2] });
    const cancelled = await seedPurchaseOrder({ quantities: [2], submit: true });
    await request(app).post(`${base}/${cancelled.po.id}/cancel`).send({}).expect(200);
    const closed = await seedPurchaseOrder({ quantities: [4], submit: true });
    await receive(closed.po.id, [{ purchaseOrderItemId: closed.itemIds[0]!, quantity: 1 }]).expect(201);
    await request(app).post(`${base}/${closed.po.id}/close`).expect(200);

    for (const seeded of [draft, cancelled, closed]) {
      const res = await receive(seeded.po.id, [{ purchaseOrderItemId: seeded.itemIds[0]!, quantity: 1 }]);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    }
    expect(await prisma.goodsReceipt.count()).toBe(1);
  });

  it('rejects items from another PO and duplicate lines with 400', async () => {
    const one = await seedPurchaseOrder({ quantities: [2], submit: true });
    const two = await seedPurchaseOrder({ quantities: [2], submit: true });
    const foreign = await receive(one.po.id, [{ purchaseOrderItemId: two.itemIds[0]!, quantity: 1 }]);
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.details[0].field).toBe('items.0.purchaseOrderItemId');

    const dup = await receive(one.po.id, [
      { purchaseOrderItemId: one.itemIds[0]!, quantity: 1 },
      { purchaseOrderItemId: one.itemIds[0]!, quantity: 1 },
    ]);
    expect(dup.status).toBe(400);
    expect((await receive(one.po.id, [])).status).toBe(400);
    expect((await receive(one.po.id, [{ purchaseOrderItemId: one.itemIds[0]!, quantity: 0 }])).status).toBe(400);
    expect(await prisma.goodsReceipt.count()).toBe(0);
  });

  it('exposes no update or delete endpoints for receipts', async () => {
    const { po, itemIds } = await seedPurchaseOrder({ quantities: [1], submit: true });
    const id = (await receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 1 }])).body.data.receipt.id as string;
    expect((await request(app).delete(`/api/v1/goods-receipts/${id}`)).status).toBe(404);
    expect((await request(app).patch(`/api/v1/goods-receipts/${id}`).send({})).status).toBe(404);
  });
});

describe('goods receipts: concurrency and atomicity', () => {
  it('12 parallel receipts of 1 against an item ordered 5: exactly 5 succeed', async () => {
    const { po, itemIds, location } = await seedPurchaseOrder({ quantities: [5], submit: true });
    const results = await Promise.all(
      Array.from({ length: 12 }, () => receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 1 }])),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s === 409)).toHaveLength(7);

    const stock = await prisma.inventory.findFirstOrThrow({ where: { locationId: location.id } });
    expect(stock.quantityOnHand).toBe(5);
    expect(await prisma.inventoryTransaction.count({ where: { type: 'RECEIPT' } })).toBe(5);
    expect(await prisma.goodsReceipt.count()).toBe(5);
    const final = await snapshot(po.id);
    expect(final.status).toBe('RECEIVED');
    expect(final.received).toEqual([5]);
  });

  it('two parallel receipts that together finish the PO leave status RECEIVED', async () => {
    for (let round = 0; round < 3; round++) {
      await truncateAll();
      const { po, itemIds } = await seedPurchaseOrder({ quantities: [1, 1], submit: true });
      const [a, b] = await Promise.all([
        receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 1 }]),
        receive(po.id, [{ purchaseOrderItemId: itemIds[1]!, quantity: 1 }]),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      const final = await snapshot(po.id);
      expect(final.status).toBe('RECEIVED');
      expect(final.received).toEqual([1, 1]);
      expect(final.ledger).toBe(2);
    }
  });

  it('rolls back the first line, receipt rows and quantities when the second line fails', async () => {
    const { po, products, itemIds } = await seedPurchaseOrder({ quantities: [3, 3], submit: true });
    // The service processes lines ordered by productId, so deactivate the product that sorts second.
    const order = products.map((p, i) => ({ id: p.id, itemId: itemIds[i]! })).sort((x, y) => x.id.localeCompare(y.id));
    await prisma.product.update({ where: { id: order[1]!.id }, data: { isActive: false } });
    const before = await snapshot(po.id);

    const res = await receive(po.id, [
      { purchaseOrderItemId: order[0]!.itemId, quantity: 2 },
      { purchaseOrderItemId: order[1]!.itemId, quantity: 2 },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_INACTIVE');

    const after = await snapshot(po.id);
    expect(after).toEqual(before);
    expect(after.inventory).toEqual([]);
    expect(after.received).toEqual([0, 0]);
    expect(after.status).toBe('SUBMITTED');
    expect(await prisma.documentSequence.count({ where: { key: { startsWith: 'GR:' } } })).toBe(0);
  });
});
