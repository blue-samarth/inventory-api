import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createLocation, createProduct } from '../helpers/factories';
import { receive, seedPurchaseOrder } from '../helpers/procurement';
import { orderAction, pay } from '../helpers/sales';
import { action, receiveStock, receiveLines, seedTransfer, stockOf } from '../helpers/transfers';
import { truncateAll } from '../setup';

const api = '/api/v1';
const ghost = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';
beforeEach(truncateAll);

async function fulfilledOrder(opts: { quantity?: number; discountAmount?: string; taxRate?: string; stock?: number } = {}) {
  const [loc, product] = [await createLocation(), await createProduct({ unitPrice: '10.00', costPrice: '4.00' })];
  await receiveStock(product.id, loc.id, opts.stock ?? 20);
  const res = await request(app).post(`${api}/sales-orders`).send({
    locationId: loc.id,
    ...(opts.discountAmount ? { discountAmount: opts.discountAmount } : {}),
    ...(opts.taxRate ? { taxRate: opts.taxRate } : {}),
    items: [{ productId: product.id, quantity: opts.quantity ?? 4 }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const order = res.body.data;
  await orderAction(order.id, 'confirm').expect(200);
  await pay(order.id).expect(201);
  await orderAction(order.id, 'fulfil').expect(200);
  return { loc, product, order };
}
const returnItems = (orderId: string, items: object[]) => request(app).post(`${api}/sales-orders/${orderId}/returns`).send({ items });

describe('discounts, taxes and payment status', () => {
  it('stores subtotal, discount, tax and total and charges exactly the total', async () => {
    const [loc, p] = [await createLocation(), await createProduct({ unitPrice: '10.00' })];
    await receiveStock(p.id, loc.id, 10);
    const res = await request(app).post(`${api}/sales-orders`).send({ locationId: loc.id, discountAmount: '4.00', taxRate: '10', items: [{ productId: p.id, quantity: 4 }] }).expect(201);
    expect(res.body.data).toMatchObject({ discountAmount: '4', taxRate: '10', taxAmount: '3.6', subtotalAmount: '40', totalAmount: '39.6', paymentStatus: 'UNPAID' });
    await orderAction(res.body.data.id, 'confirm').expect(200);
    const paid = await pay(res.body.data.id).expect(201);
    expect(paid.body.data.payment.amount).toBe('39.6');
    expect(paid.body.data.salesOrder.paymentStatus).toBe('PAID');
  });

  it('defaults to no discount or tax and rejects impossible values', async () => {
    const [loc, p] = [await createLocation(), await createProduct({ unitPrice: '10.00' })];
    await receiveStock(p.id, loc.id, 10);
    const plain = await request(app).post(`${api}/sales-orders`).send({ locationId: loc.id, items: [{ productId: p.id, quantity: 1 }] }).expect(201);
    expect(plain.body.data).toMatchObject({ subtotalAmount: '10', discountAmount: '0', taxAmount: '0', totalAmount: '10' });
    const over = await request(app).post(`${api}/sales-orders`).send({ locationId: loc.id, discountAmount: '10.01', items: [{ productId: p.id, quantity: 1 }] });
    expect(over.status).toBe(400);
    expect(over.body.error.details[0].field).toBe('discountAmount');
    expect((await request(app).post(`${api}/sales-orders`).send({ locationId: loc.id, taxRate: '100.01', items: [{ productId: p.id, quantity: 1 }] })).status).toBe(400);
    expect(await prisma.salesOrder.count()).toBe(1); // the rejected orders left nothing, not even reservations
    expect((await stockOf(p.id, loc.id)).reserved).toBe(1);
  });

  it('the database enforces total = subtotal - discount + tax', async () => {
    const { order } = await fulfilledOrder({ taxRate: '10' });
    await expect(prisma.salesOrder.update({ where: { id: order.id }, data: { totalAmount: '1.00' } })).rejects.toThrow(/total_identity/);
    await expect(prisma.salesOrder.update({ where: { id: order.id }, data: { discountAmount: '999.00', totalAmount: '0.00' } })).rejects.toThrow(/discount_range/);
  });
});

describe('sales returns', () => {
  it('refunds the paid share, restocks or writes off, and walks the payment status to REFUNDED', async () => {
    const { loc, product, order } = await fulfilledOrder({ discountAmount: '4.00', taxRate: '10' }); // paid 39.60 for 4 units
    expect(await stockOf(product.id, loc.id)).toEqual({ onHand: 16, reserved: 0 });

    const first = await returnItems(order.id, [{ productId: product.id, quantity: 1, restock: true, reason: 'wrong size' }]).expect(201);
    expect(first.body.data.returnNumber).toMatch(/^SR-\d{4}-\d{6}$/);
    expect(first.body.data.refundAmount).toBe('9.9');
    expect(await stockOf(product.id, loc.id)).toEqual({ onHand: 17, reserved: 0 });
    let detail = (await request(app).get(`${api}/sales-orders/${order.id}`)).body.data;
    expect(detail.paymentStatus).toBe('PARTIALLY_REFUNDED');

    const second = await returnItems(order.id, [{ productId: product.id, quantity: 3, restock: false }]).expect(201);
    expect(second.body.data.refundAmount).toBe('29.7');
    expect(await stockOf(product.id, loc.id)).toEqual({ onHand: 17, reserved: 0 }); // written off: no stock change
    detail = (await request(app).get(`${api}/sales-orders/${order.id}`)).body.data;
    expect(detail.paymentStatus).toBe('REFUNDED');
    expect(detail.payments.map((p: { status: string; amount: string }) => [p.status, p.amount])).toEqual([['SUCCESS', '39.6'], ['REFUNDED', '9.9'], ['REFUNDED', '29.7']]);

    const ledger = await prisma.inventoryTransaction.findMany({ where: { type: 'SALE_RETURN' } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ referenceType: 'SALES_RETURN', referenceId: first.body.data.id, quantityChange: 1 });
    expect((await request(app).get(`${api}/inventory/reconciliation`)).body.data.ok).toBe(true);

    expect((await returnItems(order.id, [{ productId: product.id, quantity: 1, restock: true }])).body.error.code).toBe('OVER_RETURN');
    const list = await request(app).get(`${api}/sales-orders/${order.id}/returns`).expect(200);
    expect(list.body.meta.total).toBe(2);
    expect((await request(app).get(`${api}/sales-returns/${first.body.data.id}`)).body.data.items[0]).toMatchObject({ restock: true, reason: 'wrong size' });
  });

  it('only fulfilled orders can be returned, and only products and quantities that were sold', async () => {
    const [loc, p, other] = [await createLocation(), await createProduct({ unitPrice: '10.00' }), await createProduct()];
    await receiveStock(p.id, loc.id, 5);
    const pending = (await request(app).post(`${api}/sales-orders`).send({ locationId: loc.id, items: [{ productId: p.id, quantity: 2 }] }).expect(201)).body.data;
    expect((await returnItems(pending.id, [{ productId: p.id, quantity: 1, restock: true }])).body.error.code).toBe('INVALID_STATE');

    const { order, product } = await fulfilledOrder({ quantity: 2 });
    expect((await returnItems(order.id, [{ productId: other.id, quantity: 1, restock: true }])).status).toBe(400);
    expect((await returnItems(order.id, [{ productId: product.id, quantity: 3, restock: true }])).body.error.code).toBe('OVER_RETURN');
    expect((await returnItems(ghost, [{ productId: product.id, quantity: 1, restock: true }])).status).toBe(404);
    expect((await returnItems(order.id, [])).status).toBe(400);
    expect((await request(app).get(`${api}/sales-returns/${ghost}`)).status).toBe(404);
    expect((await request(app).get(`${api}/sales-orders/${ghost}/returns`)).status).toBe(404);
    expect(await prisma.salesReturn.count()).toBe(0);
  });

  it('parallel returns cannot return more than was sold', async () => {
    const { order, product, loc } = await fulfilledOrder({ quantity: 4 });
    const results = await Promise.all(Array.from({ length: 4 }, () => returnItems(order.id, [{ productId: product.id, quantity: 3, restock: true }])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'OVER_RETURN')).toBe(true);
    expect((await stockOf(product.id, loc.id)).onHand).toBe(16 + 3);
  });

  it('a retried return with an idempotency key refunds once', async () => {
    const { order, product } = await fulfilledOrder({ quantity: 2 });
    const send = () => request(app).post(`${api}/sales-orders/${order.id}/returns`).set('Idempotency-Key', 'ret-1').send({ items: [{ productId: product.id, quantity: 1, restock: true }] });
    await send().expect(201);
    expect((await send()).headers['idempotent-replayed']).toBe('true');
    expect(await prisma.salesReturn.count()).toBe(1);
    expect(await prisma.payment.count({ where: { status: 'REFUNDED' } })).toBe(1);
  });
});

describe('purchase returns', () => {
  async function receivedPo(quantity = 10) {
    const seeded = await seedPurchaseOrder({ quantities: [quantity], costPrice: '10.00', submit: true });
    await receive(seeded.po.id, [{ purchaseOrderItemId: seeded.itemIds[0]!, quantity }]).then((r) => expect(r.status).toBe(201));
    return { ...seeded, productId: seeded.products[0]!.id };
  }
  const createReturn = (poId: string, items: object[], reason = 'Damaged') => request(app).post(`${api}/purchase-orders/${poId}/returns`).send({ reason, items });
  const act = (id: string, name: string) => request(app).post(`${api}/purchase-returns/${id}/${name}`);

  it('runs DRAFT -> SHIPPED -> CREDITED, removing stock at cost when shipped', async () => {
    const { po, productId, location } = await receivedPo();
    const created = await createReturn(po.id, [{ productId, quantity: 4 }]).expect(201);
    expect(created.body.data).toMatchObject({ status: 'DRAFT', creditAmount: '40', reason: 'Damaged' });
    expect(created.body.data.returnNumber).toMatch(/^PR-\d{4}-\d{6}$/);
    expect((await stockOf(productId, location.id)).onHand).toBe(10); // nothing leaves before shipping

    const shipped = await act(created.body.data.id, 'ship').expect(200);
    expect(shipped.body.data.status).toBe('SHIPPED');
    expect((await stockOf(productId, location.id)).onHand).toBe(6);
    const row = await prisma.inventoryTransaction.findFirstOrThrow({ where: { type: 'PURCHASE_RETURN' } });
    expect(row).toMatchObject({ quantityChange: -4, referenceType: 'PURCHASE_RETURN' });
    expect(row.unitCost?.toFixed(2)).toBe('10.00');

    expect((await act(created.body.data.id, 'cancel')).status).toBe(409);
    expect((await act(created.body.data.id, 'ship')).status).toBe(409);
    const credited = await act(created.body.data.id, 'credit').expect(200);
    expect(credited.body.data.status).toBe('CREDITED');
    expect((await act(created.body.data.id, 'credit')).status).toBe(409);
    expect((await request(app).get(`${api}/inventory/reconciliation`)).body.data.ok).toBe(true);
    expect((await request(app).get(`${api}/purchase-orders/${po.id}/returns`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${api}/purchase-returns?status=CREDITED`)).body.meta.total).toBe(1);
  });

  it('limits returns to what was received, counting live returns and releasing cancelled ones', async () => {
    const { po, productId } = await receivedPo(10);
    const a = await createReturn(po.id, [{ productId, quantity: 6 }]).expect(201);
    const over = await createReturn(po.id, [{ productId, quantity: 5 }]);
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({ code: 'OVER_RETURN', details: { received: 10, returnable: 4, requested: 5 } });
    await act(a.body.data.id, 'cancel').expect(200);
    await createReturn(po.id, [{ productId, quantity: 10 }]).expect(201);
  });

  it('refuses returns for goods that were never received or are not on the order', async () => {
    const unreceived = await seedPurchaseOrder({ quantities: [5], submit: true });
    expect((await createReturn(unreceived.po.id, [{ productId: unreceived.products[0]!.id, quantity: 1 }])).body.error.code).toBe('OVER_RETURN');
    const { po } = await receivedPo();
    expect((await createReturn(po.id, [{ productId: (await createProduct()).id, quantity: 1 }])).status).toBe(400);
    expect((await createReturn(ghost, [{ productId: ghost, quantity: 1 }])).status).toBe(404);
    expect((await createReturn(po.id, [])).status).toBe(400);
    expect((await act(ghost, 'ship')).status).toBe(404);
  });

  it('shipping without the stock fails whole and leaves the return in DRAFT', async () => {
    const { po, productId, location } = await receivedPo(10);
    const ret = await createReturn(po.id, [{ productId, quantity: 8 }]).expect(201);
    await request(app).post(`${api}/inventory/adjust`).send({ productId, locationId: location.id, quantityChange: -5, reason: 'sold elsewhere' }).expect(201);
    const res = await act(ret.body.data.id, 'ship');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await prisma.purchaseReturn.findUniqueOrThrow({ where: { id: ret.body.data.id } })).status).toBe('DRAFT');
    expect((await stockOf(productId, location.id)).onHand).toBe(5);
  });

  it('parallel return requests cannot claim more than was received', async () => {
    const { po, productId } = await receivedPo(10);
    const results = await Promise.all(Array.from({ length: 6 }, () => createReturn(po.id, [{ productId, quantity: 4 }])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
  });

  it('parallel ship requests remove the stock once', async () => {
    const { po, productId, location } = await receivedPo(10);
    const ret = await createReturn(po.id, [{ productId, quantity: 4 }]).expect(201);
    const results = await Promise.all(Array.from({ length: 5 }, () => act(ret.body.data.id, 'ship')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await stockOf(productId, location.id)).onHand).toBe(6);
  });
});

describe('stock in transit', () => {
  it('shows dispatched stock until it is received, damaged or missing, valued at the dispatch cost', async () => {
    const { transfer, products, source, destination } = await seedTransfer({ stock: [10], quantities: [10] });
    const productId = products[0]!.id;
    expect((await request(app).get(`${api}/reports/in-transit`)).body.data).toEqual({ transfers: [], totals: { units: 0, value: '0.00' } });
    await action(transfer.id, 'approve').expect(200);
    expect((await request(app).get(`${api}/reports/in-transit`)).body.data.totals.units).toBe(0); // approved, not yet on the road

    await action(transfer.id, 'dispatch').expect(200);
    const dispatched = await request(app).get(`${api}/reports/in-transit`).expect(200);
    expect(dispatched.body.data.totals).toEqual({ units: 10, value: '50.00' });
    expect(dispatched.body.data.transfers[0]).toMatchObject({ transferNumber: expect.stringMatching(/^TR-/), productId, inTransit: 10, unitCost: '5.0000', value: '50.00', status: 'DISPATCHED' });
    // on-hand at both ends excludes it
    expect((await stockOf(productId, source.id)).onHand).toBe(0);
    expect((await stockOf(productId, destination.id)).onHand).toBe(0);

    await receiveLines(transfer.id, [{ productId, quantityReceived: 6, quantityDamaged: 1 }]).expect(200);
    const partial = await request(app).get(`${api}/reports/in-transit?destinationLocationId=${destination.id}&productId=${productId}`).expect(200);
    expect(partial.body.data.totals).toEqual({ units: 3, value: '15.00' });
    expect(partial.body.data.transfers[0].status).toBe('PARTIALLY_RECEIVED');
    expect((await request(app).get(`${api}/reports/in-transit?sourceLocationId=${destination.id}`)).body.data.transfers).toEqual([]);

    await receiveLines(transfer.id, [{ productId, quantityReceived: 2, quantityMissing: 1 }]).expect(200);
    expect((await request(app).get(`${api}/reports/in-transit`)).body.data.totals).toEqual({ units: 0, value: '0.00' });
    expect((await request(app).get(`${api}/reports/in-transit?sourceLocationId=${ghost}`)).status).toBe(404);
    expect((await request(app).get(`${api}/reports/in-transit?limit=0`)).status).toBe(400);
  });
});
