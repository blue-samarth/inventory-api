import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createLocation, createProduct, createSupplier } from '../helpers/factories';
import { receive, seedPurchaseOrder } from '../helpers/procurement';
import { truncateAll } from '../setup';

const base = '/api/v1/purchase-orders';

beforeEach(truncateAll);

describe('purchase orders: creation', () => {
  it('computes exact decimal totals, defaults unitCost to product costPrice and numbers sequentially', async () => {
    const supplier = await createSupplier();
    const location = await createLocation();
    const a = await createProduct({ costPrice: '10.50' });
    const b = await createProduct({ costPrice: '1.00' });
    const c = await createProduct({ costPrice: '0.10' });

    const res = await request(app)
      .post(base)
      .send({
        supplierId: supplier.id,
        destinationLocationId: location.id,
        notes: 'first order',
        items: [
          { productId: a.id, quantityOrdered: 3 },
          { productId: b.id, quantityOrdered: 2, unitCost: '4.25' },
          { productId: c.id, quantityOrdered: 3 },
        ],
      });
    expect(res.status).toBe(201);
    const data = res.body.data;
    expect(data.status).toBe('DRAFT');
    expect(data.poNumber).toMatch(/^PO-\d{4}-000001$/);
    expect(data.totalAmount).toBe('40.3'); // 31.5 + 8.5 + 0.3, no float drift
    const bySku = Object.fromEntries(data.items.map((i: { productId: string }) => [i.productId, i]));
    expect(bySku[a.id]).toMatchObject({ unitCost: '10.5', lineTotal: '31.5', outstanding: 3, quantityReceived: 0 });
    expect(bySku[b.id]).toMatchObject({ unitCost: '4.25', lineTotal: '8.5' });
    expect(bySku[c.id]).toMatchObject({ unitCost: '0.1', lineTotal: '0.3' });
    expect(data.supplier.id).toBe(supplier.id);
    expect(data.destinationLocation.id).toBe(location.id);

    const second = await seedPurchaseOrder({ quantities: [1] });
    expect(second.po.poNumber).toMatch(/-000002$/);
  });

  it('rejects duplicate products and bad payloads with 400', async () => {
    const supplier = await createSupplier();
    const location = await createLocation();
    const p = await createProduct();
    const dup = await request(app)
      .post(base)
      .send({
        supplierId: supplier.id,
        destinationLocationId: location.id,
        items: [
          { productId: p.id, quantityOrdered: 1 },
          { productId: p.id, quantityOrdered: 2 },
        ],
      });
    expect(dup.status).toBe(400);
    expect(dup.body.error.details[0].field).toBe('items');

    const empty = await request(app).post(base).send({ supplierId: supplier.id, destinationLocationId: location.id, items: [] });
    expect(empty.status).toBe(400);
    const tooMany = await request(app)
      .post(base)
      .send({ supplierId: supplier.id, destinationLocationId: location.id, items: [{ productId: p.id, quantityOrdered: 1_000_001 }] });
    expect(tooMany.status).toBe(400);
  });

  it('rejects inactive or missing supplier, location and product', async () => {
    const supplier = await createSupplier();
    const location = await createLocation();
    const product = await createProduct();
    const payload = () => ({
      supplierId: supplier.id,
      destinationLocationId: location.id,
      items: [{ productId: product.id, quantityOrdered: 1 }],
    });
    expect((await request(app).post(base).send(payload())).status).toBe(201);

    await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: false } });
    const s = await request(app).post(base).send(payload());
    expect(s.status).toBe(400);
    expect(s.body.error.details[0].field).toBe('supplierId');
    await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: true } });

    await prisma.location.update({ where: { id: location.id }, data: { isActive: false } });
    expect((await request(app).post(base).send(payload())).body.error.details[0].field).toBe('destinationLocationId');
    await prisma.location.update({ where: { id: location.id }, data: { isActive: true } });

    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
    expect((await request(app).post(base).send(payload())).body.error.details[0].field).toBe('items.0.productId');

    const ghost = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';
    expect((await request(app).post(base).send({ ...payload(), supplierId: ghost })).status).toBe(400);
  });
});

describe('purchase orders: editing and transitions', () => {
  it('edits a DRAFT (header and wholesale item replacement) and recomputes totals', async () => {
    const { po, products } = await seedPurchaseOrder({ quantities: [2], costPrice: '5.00' });
    const other = await createProduct({ costPrice: '2.50' });
    const res = await request(app)
      .patch(`${base}/${po.id}`)
      .send({ notes: 'updated', items: [{ productId: other.id, quantityOrdered: 4 }] });
    expect(res.status).toBe(200);
    expect(res.body.data.notes).toBe('updated');
    expect(res.body.data.totalAmount).toBe('10');
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].productId).toBe(other.id);
    expect(products[0]).toBeDefined();
    expect((await request(app).patch(`${base}/${po.id}`).send({})).status).toBe(400);
  });

  it('refuses edits after submit with 409 INVALID_STATE', async () => {
    const { po } = await seedPurchaseOrder({ quantities: [1], submit: true });
    const res = await request(app).patch(`${base}/${po.id}`).send({ notes: 'too late' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
  });

  it('submits, cancels and closes along valid paths', async () => {
    const draft = await seedPurchaseOrder({ quantities: [1] });
    const submitted = await request(app).post(`${base}/${draft.po.id}/submit`);
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe('SUBMITTED');
    expect(submitted.body.data.submittedAt).toBeTruthy();

    const cancelled = await request(app).post(`${base}/${draft.po.id}/cancel`).send({ reason: 'changed mind' });
    expect(cancelled.body.data.status).toBe('CANCELLED');
    expect(cancelled.body.data.cancelledAt).toBeTruthy();
    expect(cancelled.body.data.notes).toContain('Cancelled: changed mind');

    const direct = await seedPurchaseOrder({ quantities: [1] });
    expect((await request(app).post(`${base}/${direct.po.id}/cancel`).send({})).body.data.status).toBe('CANCELLED');

    const partial = await seedPurchaseOrder({ quantities: [5], submit: true });
    await receive(partial.po.id, [{ purchaseOrderItemId: partial.itemIds[0]!, quantity: 2 }]).expect(201);
    const closed = await request(app).post(`${base}/${partial.po.id}/close`);
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('CLOSED');
    expect(closed.body.data.closedAt).toBeTruthy();
  });

  it('rejects invalid transitions with 409 INVALID_STATE', async () => {
    const { po } = await seedPurchaseOrder({ quantities: [1] });
    const stateError = (res: request.Response) => {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    };
    stateError(await request(app).post(`${base}/${po.id}/close`)); // DRAFT -> CLOSED
    await request(app).post(`${base}/${po.id}/submit`).expect(200);
    stateError(await request(app).post(`${base}/${po.id}/submit`)); // SUBMITTED -> SUBMITTED
    stateError(await request(app).post(`${base}/${po.id}/close`)); // SUBMITTED -> CLOSED
    await request(app).post(`${base}/${po.id}/cancel`).send({}).expect(200);
    stateError(await request(app).post(`${base}/${po.id}/cancel`).send({}));
    stateError(await request(app).post(`${base}/${po.id}/submit`));
    expect((await request(app).post(`${base}/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d/submit`)).status).toBe(404);
  });

  it('blocks submit when the supplier or location became inactive', async () => {
    const { po, supplier } = await seedPurchaseOrder({ quantities: [1] });
    await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: false } });
    const res = await request(app).post(`${base}/${po.id}/submit`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SUPPLIER_INACTIVE');
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe('DRAFT');
  });
});

describe('purchase orders: reading', () => {
  it('returns detail with items, outstanding quantities and receipt summaries; 404 when missing', async () => {
    const { po, itemIds } = await seedPurchaseOrder({ quantities: [10], submit: true });
    await receive(po.id, [{ purchaseOrderItemId: itemIds[0]!, quantity: 4 }]).expect(201);
    const res = await request(app).get(`${base}/${po.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('PARTIALLY_RECEIVED');
    expect(res.body.data.items[0]).toMatchObject({ quantityOrdered: 10, quantityReceived: 4, outstanding: 6 });
    expect(res.body.data.items[0].sku).toBeTruthy();
    expect(res.body.data.receipts).toHaveLength(1);
    expect(res.body.data.receipts[0]).toMatchObject({ lineCount: 1, totalQuantity: 4 });
    expect((await request(app).get(`${base}/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d`)).status).toBe(404);
  });

  it('filters and paginates the list', async () => {
    const a = await seedPurchaseOrder({ quantities: [1], submit: true });
    const b = await seedPurchaseOrder({ quantities: [1] });
    await seedPurchaseOrder({ quantities: [1] });

    expect((await request(app).get(base)).body.meta).toEqual({ page: 1, limit: 20, total: 3 });
    expect((await request(app).get(`${base}?status=SUBMITTED`)).body.data.map((p: { id: string }) => p.id)).toEqual([a.po.id]);
    expect((await request(app).get(`${base}?status=DRAFT`)).body.meta.total).toBe(2);
    expect((await request(app).get(`${base}?supplierId=${b.supplier.id}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?destinationLocationId=${a.location.id}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}?search=${b.po.poNumber}`)).body.meta.total).toBe(1);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect((await request(app).get(`${base}?from=${future}`)).body.meta.total).toBe(0);
    expect((await request(app).get(`${base}?to=${future}`)).body.meta.total).toBe(3);
    const page = await request(app).get(`${base}?limit=2&page=2`);
    expect(page.body.data).toHaveLength(1);
    expect((await request(app).get(`${base}?status=NOPE`)).status).toBe(400);
  });
});
