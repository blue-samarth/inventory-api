import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createCustomer, createLocation, createProduct } from '../helpers/factories';
import { orderAction, pay, seedPaidOrder, seedSale } from '../helpers/sales';
import { receiveStock, stockOf } from '../helpers/transfers';
import { truncateAll } from '../setup';

const base = '/api/v1/sales-orders';
const ghost = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';

beforeEach(truncateAll);

async function assertInventoryInvariants() {
  const rows = await prisma.inventory.findMany();
  expect(rows.every((r) => r.quantityReserved >= 0 && r.quantityOnHand >= r.quantityReserved)).toBe(true);
  const sums = await prisma.inventoryTransaction.aggregate({ _sum: { quantityChange: true, reservedChange: true } });
  expect(sums._sum.quantityChange ?? 0).toBe(rows.reduce((s, r) => s + r.quantityOnHand, 0));
  expect(sums._sum.reservedChange ?? 0).toBe(rows.reduce((s, r) => s + r.quantityReserved, 0));
}

describe('sales order happy path', () => {
  it('create reserves stock, then confirm, pay and fulfil consume it', async () => {
    const { location, products, order } = await seedSale({ stock: [10], quantities: [3], unitPrice: '19.99' });
    const p = products[0]!;
    expect(order.orderNumber).toMatch(/^SO-\d{4}-000001$/);

    const created = (await request(app).get(`${base}/${order.id}`)).body.data;
    expect(created).toMatchObject({ status: 'PENDING', paymentStatus: 'UNPAID', totalAmount: '59.97' });
    expect(created.items[0]).toMatchObject({ quantity: 3, unitPrice: '19.99', lineTotal: '59.97', sku: p.sku });
    expect(created.customer).toBeNull();
    expect(await stockOf(p.id, location.id)).toEqual({ onHand: 10, reserved: 3 });
    const availability = await request(app).get(`/api/v1/inventory/availability?productId=${p.id}&locationId=${location.id}`);
    expect(availability.body.data).toMatchObject({ onHand: 10, reserved: 3, available: 7 });

    const confirmed = await orderAction(order.id, 'confirm');
    expect(confirmed.body.data).toMatchObject({ status: 'CONFIRMED' });
    expect(confirmed.body.data.confirmedAt).toBeTruthy();

    const paid = await pay(order.id, 'CARD');
    expect(paid.status).toBe(201);
    expect(paid.body.data.payment).toMatchObject({ amount: '59.97', method: 'CARD', status: 'SUCCESS' });
    expect(paid.body.data.payment.reference).toMatch(/^SIM-[0-9a-f]{8}$/);
    expect(paid.body.data.salesOrder.paymentStatus).toBe('PAID');

    const fulfilled = await orderAction(order.id, 'fulfil');
    expect(fulfilled.status).toBe(200);
    expect(fulfilled.body.data.status).toBe('FULFILLED');
    expect(fulfilled.body.data.fulfilledAt).toBeTruthy();
    expect(await stockOf(p.id, location.id)).toEqual({ onHand: 7, reserved: 0 });

    const rows = await prisma.inventoryTransaction.findMany({ where: { productId: p.id }, orderBy: { seq: 'asc' } });
    expect(rows.map((t) => [t.type, t.quantityChange, t.reservedChange, t.balanceAfter, t.reservedAfter])).toEqual([
      ['RECEIPT', 10, 0, 10, 0],
      ['RESERVE', 0, 3, 10, 3],
      ['SALE', -3, -3, 7, 0],
    ]);
    const sale = rows[2]!;
    expect(sale).toMatchObject({ referenceType: 'SALES_ORDER', referenceId: order.id });
    await assertInventoryInvariants();
  });

  it('supports a known customer and rejects an inactive or unknown one', async () => {
    const customer = await createCustomer({ name: 'Known' });
    const { order } = await seedSale({ stock: [2], quantities: [1], customerId: customer.id });
    const detail = (await request(app).get(`${base}/${order.id}`)).body.data;
    expect(detail.customer).toMatchObject({ id: customer.id, name: 'Known' });

    const location = await createLocation();
    const product = await createProduct();
    await receiveStock(product.id, location.id, 5);
    const body = (customerId: string) => ({ locationId: location.id, customerId, items: [{ productId: product.id, quantity: 1 }] });
    expect((await request(app).post(base).send(body(ghost))).body.error.details[0].field).toBe('customerId');
    await prisma.customer.update({ where: { id: customer.id }, data: { isActive: false } });
    expect((await request(app).post(base).send(body(customer.id))).status).toBe(400);
  });
});

describe('sales order creation rules', () => {
  it('keeps the price snapshot after the product price changes', async () => {
    const { products, order } = await seedSale({ stock: [5], quantities: [2], unitPrice: '10.00' });
    await prisma.product.update({ where: { id: products[0]!.id }, data: { unitPrice: '99.00' } });
    const detail = (await request(app).get(`${base}/${order.id}`)).body.data;
    expect(detail.items[0].unitPrice).toBe('10');
    expect(detail.totalAmount).toBe('20');
  });

  it('reports every short line together and reserves nothing', async () => {
    const location = await createLocation();
    const [a, b, c] = [await createProduct(), await createProduct(), await createProduct()];
    await receiveStock(a.id, location.id, 5);
    await receiveStock(b.id, location.id, 1);
    // c has no stock row at all
    const res = await request(app)
      .post(base)
      .send({
        locationId: location.id,
        items: [
          { productId: a.id, quantity: 2 },
          { productId: b.id, quantity: 4 },
          { productId: c.id, quantity: 1 },
        ],
      });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    const lines = res.body.error.details.lines as { productId: string; requested: number; available: number }[];
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.productId === b.id)).toEqual({ productId: b.id, requested: 4, available: 1 });
    expect(lines.find((l) => l.productId === c.id)).toEqual({ productId: c.id, requested: 1, available: 0 });

    expect(await stockOf(a.id, location.id)).toEqual({ onHand: 5, reserved: 0 });
    expect(await prisma.salesOrder.count()).toBe(0);
    expect(await prisma.documentSequence.count({ where: { key: { startsWith: 'SO:' } } })).toBe(0);
    expect(await prisma.inventoryTransaction.count({ where: { type: 'RESERVE' } })).toBe(0);
  });

  it('rejects inactive product or location, duplicates and bad quantities', async () => {
    const location = await createLocation();
    const product = await createProduct();
    await receiveStock(product.id, location.id, 5);
    const body = { locationId: location.id, items: [{ productId: product.id, quantity: 1 }] };
    const create = (b: object) => request(app).post(base).send(b);

    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
    expect((await create(body)).body.error.details[0].field).toBe('items.0.productId');
    await prisma.product.update({ where: { id: product.id }, data: { isActive: true } });
    await prisma.location.update({ where: { id: location.id }, data: { isActive: false } });
    expect((await create(body)).body.error.details[0].field).toBe('locationId');
    await prisma.location.update({ where: { id: location.id }, data: { isActive: true } });

    expect((await create({ ...body, items: [body.items[0], body.items[0]] })).status).toBe(400);
    expect((await create({ ...body, items: [] })).status).toBe(400);
    expect((await create({ ...body, items: [{ productId: product.id, quantity: 10_001 }] })).status).toBe(400);
    expect((await create({ ...body, locationId: ghost })).status).toBe(400);
    expect((await create(body)).status).toBe(201);
  });
});

describe('payments and fulfilment rules', () => {
  it('blocks fulfil before confirm (INVALID_STATE) and before payment (PAYMENT_REQUIRED)', async () => {
    const { order } = await seedSale({ stock: [3], quantities: [1] });
    const early = await orderAction(order.id, 'fulfil');
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('INVALID_STATE');

    await orderAction(order.id, 'confirm').expect(200);
    const unpaid = await orderAction(order.id, 'fulfil');
    expect(unpaid.status).toBe(409);
    expect(unpaid.body.error.code).toBe('PAYMENT_REQUIRED');

    await pay(order.id).expect(201);
    await orderAction(order.id, 'fulfil').expect(200);
    expect((await orderAction(order.id, 'fulfil')).status).toBe(409);
    expect((await orderAction(order.id, 'confirm')).status).toBe(409);
  });

  it('allows payment while PENDING, rejects a second payment, and ignores any client amount', async () => {
    const { order } = await seedSale({ stock: [3], quantities: [1], unitPrice: '12.50' });
    expect((await pay(order.id, 'CASH', { amount: 1 })).status).toBe(400);
    const first = await pay(order.id, 'UPI');
    expect(first.status).toBe(201);
    expect(first.body.data.payment.amount).toBe('12.5');
    const second = await pay(order.id);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('INVALID_STATE');
    expect((await request(app).get(`${base}/${order.id}`)).body.data.payments).toHaveLength(1);
    expect((await orderAction(order.id, 'payments', { method: 'BITCOIN' })).status).toBe(400);
  });

  it('records a failed payment and then accepts a successful retry', async () => {
    const { order } = await seedSale({ stock: [3], quantities: [1] });
    const failed = await pay(order.id, 'CARD', { simulateFailure: true });
    expect(failed.status).toBe(201);
    expect(failed.body.data.payment.status).toBe('FAILED');
    expect(failed.body.data.salesOrder.paymentStatus).toBe('FAILED');

    const retry = await pay(order.id, 'CARD');
    expect(retry.body.data.payment.status).toBe('SUCCESS');
    const detail = (await request(app).get(`${base}/${order.id}`)).body.data;
    expect(detail.paymentStatus).toBe('PAID');
    expect(detail.payments.map((p: { status: string }) => p.status)).toEqual(['FAILED', 'SUCCESS']);
  });
});

describe('cancellation', () => {
  it('cancelling a PENDING order releases its stock', async () => {
    const { location, products, order } = await seedSale({ stock: [5], quantities: [4] });
    const res = await orderAction(order.id, 'cancel', { reason: 'customer left' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'customer left', paymentStatus: 'UNPAID' });
    expect(res.body.data.cancelledAt).toBeTruthy();
    expect(await stockOf(products[0]!.id, location.id)).toEqual({ onHand: 5, reserved: 0 });
    const release = await prisma.inventoryTransaction.findFirstOrThrow({ where: { type: 'RELEASE' } });
    expect(release).toMatchObject({ quantityChange: 0, reservedChange: -4, referenceType: 'SALES_ORDER', referenceId: order.id });
    await assertInventoryInvariants();
  });

  it('cancelling a CONFIRMED and PAID order refunds the payment and releases stock', async () => {
    const { location, products, order } = await seedPaidOrder({ stock: [5], quantities: [2], unitPrice: '7.25' });
    const res = await orderAction(order.id, 'cancel');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CANCELLED');
    expect(res.body.data.paymentStatus).toBe('REFUNDED');
    const payments = res.body.data.payments as { status: string; amount: string }[];
    expect(payments.map((p) => p.status)).toEqual(['SUCCESS', 'REFUNDED']);
    expect(payments.every((p) => p.amount === '14.5')).toBe(true);
    expect(await stockOf(products[0]!.id, location.id)).toEqual({ onHand: 5, reserved: 0 });
    expect((await orderAction(order.id, 'cancel')).status).toBe(409);
    expect((await pay(order.id)).status).toBe(409);
  });

  it('cannot cancel a FULFILLED order', async () => {
    const { order } = await seedPaidOrder({ stock: [3], quantities: [1] });
    await orderAction(order.id, 'fulfil').expect(200);
    const res = await orderAction(order.id, 'cancel');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect((await orderAction(ghost, 'cancel')).status).toBe(404);
  });
});

describe('listing', () => {
  it('filters and paginates', async () => {
    const customer = await createCustomer();
    const a = await seedSale({ stock: [5], quantities: [1], customerId: customer.id });
    const b = await seedPaidOrder({ stock: [5], quantities: [1] });
    await seedSale({ stock: [5], quantities: [1] });
    await orderAction(a.order.id, 'cancel').expect(200);

    expect((await request(app).get(base)).body.meta).toEqual({ page: 1, limit: 20, total: 3 });
    expect((await request(app).get(`${base}?status=CANCELLED`)).body.data.map((o: { id: string }) => o.id)).toEqual([a.order.id]);
    expect((await request(app).get(`${base}?status=CONFIRMED`)).body.data.map((o: { id: string }) => o.id)).toEqual([b.order.id]);
    expect((await request(app).get(`${base}?paymentStatus=PAID`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?customerId=${customer.id}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?locationId=${b.location.id}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?search=${b.order.orderNumber}`)).body.meta.total).toBe(1);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect((await request(app).get(`${base}?from=${future}`)).body.meta.total).toBe(0);
    expect((await request(app).get(`${base}?to=${future}`)).body.meta.total).toBe(3);
    expect((await request(app).get(`${base}?limit=2&page=2`)).body.data).toHaveLength(1);
    expect((await request(app).get(`${base}/${ghost}`)).status).toBe(404);
    expect((await request(app).get(`${base}?status=NOPE`)).status).toBe(400);
  });
});

describe('sales concurrency and atomicity', () => {
  it('12 parallel orders of 1 against stock 5: exactly 5 succeed', async () => {
    const location = await createLocation();
    const product = await createProduct();
    await receiveStock(product.id, location.id, 5);
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        request(app).post(base).send({ locationId: location.id, items: [{ productId: product.id, quantity: 1 }] }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    const failed = results.filter((r) => r.status === 409);
    expect(failed).toHaveLength(7);
    expect(failed.every((r) => r.body.error.code === 'INSUFFICIENT_STOCK')).toBe(true);
    expect(await stockOf(product.id, location.id)).toEqual({ onHand: 5, reserved: 5 });
    expect(await prisma.salesOrder.count()).toBe(5);
    const numbers = (await prisma.salesOrder.findMany()).map((o) => o.orderNumber).sort();
    expect(numbers.map((n) => n.slice(-6))).toEqual(['000001', '000002', '000003', '000004', '000005']); // gapless
    await assertInventoryInvariants();
  });

  it('fulfilling the same order with 6 parallel requests succeeds once and deducts stock once', async () => {
    const { location, products, order } = await seedPaidOrder({ stock: [5], quantities: [3] });
    const results = await Promise.all(Array.from({ length: 6 }, () => orderAction(order.id, 'fulfil')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    expect(await stockOf(products[0]!.id, location.id)).toEqual({ onHand: 2, reserved: 0 });
    expect(await prisma.inventoryTransaction.count({ where: { type: 'SALE' } })).toBe(1);
    await assertInventoryInvariants();
  });

  it('paying the same order with 5 parallel requests records exactly one SUCCESS payment', async () => {
    const { order } = await seedSale({ stock: [3], quantities: [1] });
    const results = await Promise.all(Array.from({ length: 5 }, () => pay(order.id)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await prisma.payment.count({ where: { status: 'SUCCESS' } })).toBe(1);
    expect(await prisma.payment.count()).toBe(1);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('PAID');
  });

  it('cancel racing fulfil on the same order: exactly one wins and inventory stays consistent', async () => {
    for (let round = 0; round < 4; round++) {
      await truncateAll();
      const { order } = await seedPaidOrder({ stock: [5], quantities: [3] });
      const [fulfil, cancel] = await Promise.all([orderAction(order.id, 'fulfil'), orderAction(order.id, 'cancel')]);
      expect([fulfil.status, cancel.status].sort()).toEqual([200, 409]);
      const final = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
      expect(final.status).toBe(fulfil.status === 200 ? 'FULFILLED' : 'CANCELLED');
      if (final.status === 'CANCELLED') expect(final.paymentStatus).toBe('REFUNDED');
      await assertInventoryInvariants();
    }
  });

  it('leaves no order row and no reservation when a later line fails', async () => {
    const location = await createLocation();
    const [first, second] = [await createProduct(), await createProduct()].sort((x, y) => x.id.localeCompare(y.id));
    await receiveStock(first!.id, location.id, 10); // reserved first, sufficient
    await receiveStock(second!.id, location.id, 1); // short
    const res = await request(app)
      .post(base)
      .send({
        locationId: location.id,
        items: [
          { productId: first!.id, quantity: 4 },
          { productId: second!.id, quantity: 3 },
        ],
      });
    expect(res.status).toBe(409);
    expect(await stockOf(first!.id, location.id)).toEqual({ onHand: 10, reserved: 0 });
    expect(await stockOf(second!.id, location.id)).toEqual({ onHand: 1, reserved: 0 });
    expect(await prisma.salesOrder.count()).toBe(0);
    expect(await prisma.salesOrderItem.count()).toBe(0);
    expect(await prisma.inventoryTransaction.count({ where: { type: 'RESERVE' } })).toBe(0);
    await assertInventoryInvariants();
  });
});
