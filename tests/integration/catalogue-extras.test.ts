import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createBrand, createCategory, createLocation, createProduct } from '../helpers/factories';
import { truncateAll } from '../setup';

const api = '/api/v1';
beforeEach(truncateAll);

async function productBody(extra: object = {}) {
  const [category, brand] = [await createCategory(), await createBrand()];
  return { sku: `TEE-${Math.random().toString(36).slice(2, 8)}`, name: 'Tee', categoryId: category.id, brandId: brand.id, unitPrice: '19.99', costPrice: '7.50', ...extra };
}

describe('barcodes', () => {
  it('creates, looks up, updates and enforces uniqueness', async () => {
    const created = await request(app).post(`${api}/products`).send(await productBody({ barcode: '5901234123457' })).expect(201);
    expect(created.body.data.barcode).toBe('5901234123457');
    const found = await request(app).get(`${api}/products/barcode/5901234123457`).expect(200);
    expect(found.body.data.id).toBe(created.body.data.id);

    const dup = await request(app).post(`${api}/products`).send(await productBody({ barcode: '5901234123457' }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_BARCODE');

    const other = await request(app).post(`${api}/products`).send(await productBody()).expect(201);
    expect((await request(app).patch(`${api}/products/${other.body.data.id}`).send({ barcode: '5901234123457' })).body.error.code).toBe('DUPLICATE_BARCODE');
    await request(app).patch(`${api}/products/${other.body.data.id}`).send({ barcode: 'NEWCODE-1' }).expect(200);
    await request(app).patch(`${api}/products/${other.body.data.id}`).send({ barcode: null }).expect(200);
    expect((await request(app).get(`${api}/products/barcode/NEWCODE-1`)).status).toBe(404);
    expect((await request(app).get(`${api}/products/barcode/ab`)).status).toBe(400);
    expect((await request(app).post(`${api}/products`).send(await productBody({ barcode: 'bad code' }))).status).toBe(400);
    expect((await request(app).get(`${api}/products?barcode=5901234123457`)).body.meta.total).toBe(1);
  });

  it('the database rejects a malformed barcode written directly', async () => {
    const p = await createProduct();
    await expect(prisma.product.update({ where: { id: p.id }, data: { barcode: 'a b' } })).rejects.toThrow(/barcode_format/);
  });
});

describe('product variants', () => {
  it('links variants to a parent with their own SKU, barcode and stock', async () => {
    const parent = (await request(app).post(`${api}/products`).send(await productBody({ sku: 'TEE' })).expect(201)).body.data;
    const m = (await request(app).post(`${api}/products`).send(await productBody({ sku: 'TEE-M', parentId: parent.id, variantAttributes: { size: 'M', colour: 'Black' }, barcode: 'TEE-M-0001' })).expect(201)).body.data;
    await request(app).post(`${api}/products`).send(await productBody({ sku: 'TEE-L', parentId: parent.id, variantAttributes: { size: 'L' } })).expect(201);
    expect(m).toMatchObject({ parentId: parent.id, variantAttributes: { size: 'M', colour: 'Black' } });

    const variants = await request(app).get(`${api}/products?parentId=${parent.id}`).expect(200);
    expect(variants.body.data.map((v: { sku: string }) => v.sku).sort()).toEqual(['TEE-L', 'TEE-M']);

    // stock is per SKU
    const loc = await createLocation();
    await request(app).post(`${api}/inventory/receive`).send({ productId: m.id, locationId: loc.id, quantity: 5 }).expect(201);
    expect((await request(app).get(`${api}/inventory/availability?productId=${m.id}`)).body.data.onHand).toBe(5);
    expect((await request(app).get(`${api}/inventory/availability?productId=${parent.id}`)).body.data.onHand).toBe(0);

    await request(app).patch(`${api}/products/${m.id}`).send({ variantAttributes: null }).expect(200);
    expect((await request(app).get(`${api}/products/${m.id}`)).body.data.variantAttributes).toBeNull();
  });

  it('rejects unknown, inactive and nested parents', async () => {
    const parent = (await request(app).post(`${api}/products`).send(await productBody({ sku: 'PAR1' })).expect(201)).body.data;
    const child = (await request(app).post(`${api}/products`).send(await productBody({ sku: 'CHD1', parentId: parent.id })).expect(201)).body.data;
    for (const parentId of ['3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d', child.id]) {
      const res = await request(app).post(`${api}/products`).send(await productBody({ sku: `VAR-${Math.random().toString(36).slice(2, 6)}`, parentId }));
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('parentId');
    }
    await request(app).delete(`${api}/products/${parent.id}`).expect(200);
    expect((await request(app).post(`${api}/products`).send(await productBody({ sku: 'CHD2', parentId: parent.id }))).status).toBe(400);
  });

  it('the database refuses a product that is its own parent', async () => {
    const p = await createProduct();
    await expect(prisma.product.update({ where: { id: p.id }, data: { parentId: p.id } })).rejects.toThrow(/parent_not_self/);
  });
});

describe('units of measure', () => {
  it('defines, lists, converts and removes alternative units', async () => {
    const p = await createProduct({ unit: 'PCS' });
    await request(app).post(`${api}/products/${p.id}/uoms`).send({ unit: 'box', factor: 12 }).expect(201);
    await request(app).post(`${api}/products/${p.id}/uoms`).send({ unit: 'PALLET', factor: 480 }).expect(201);
    const list = await request(app).get(`${api}/products/${p.id}/uoms`).expect(200);
    expect(list.body.data).toEqual({ baseUnit: 'PCS', units: [{ unit: 'PCS', factor: 1 }, expect.objectContaining({ unit: 'BOX', factor: 12 }), expect.objectContaining({ unit: 'PALLET', factor: 480 })] });

    expect((await request(app).post(`${api}/products/${p.id}/uoms`).send({ unit: 'BOX', factor: 6 })).body.error.code).toBe('DUPLICATE_UNIT');
    expect((await request(app).post(`${api}/products/${p.id}/uoms`).send({ unit: 'pcs', factor: 6 })).body.error.code).toBe('DUPLICATE_UNIT');

    const conv = await request(app).get(`${api}/products/${p.id}/convert?quantity=2&from=PALLET&to=BOX`).expect(200);
    expect(conv.body.data).toMatchObject({ result: '80', exact: true });
    expect((await request(app).get(`${api}/products/${p.id}/convert?quantity=1&from=BOX&to=PALLET`)).body.data).toMatchObject({ result: '0.025', exact: false });
    expect((await request(app).get(`${api}/products/${p.id}/convert?quantity=1&from=BOX&to=CRATE`)).status).toBe(400);

    await request(app).delete(`${api}/products/${p.id}/uoms/box`).expect(200);
    expect((await request(app).delete(`${api}/products/${p.id}/uoms/BOX`)).status).toBe(404);
    expect((await request(app).get(`${api}/products/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d/uoms`)).status).toBe(404);
  });

  it('receives and adjusts in an alternative unit, converting quantity and cost to the base unit', async () => {
    const [p, l] = [await createProduct({ costPrice: '1.00' }), await createLocation()];
    await request(app).post(`${api}/products/${p.id}/uoms`).send({ unit: 'BOX', factor: 12 }).expect(201);
    const res = await request(app).post(`${api}/inventory/receive`).send({ productId: p.id, locationId: l.id, quantity: 2, unit: 'box', unitCost: '60' }).expect(201);
    expect(res.body.data.balance.onHand).toBe(24);
    expect((await prisma.inventory.findFirstOrThrow()).averageCost.toFixed(4)).toBe('5.0000');
    await request(app).post(`${api}/inventory/adjust`).send({ productId: p.id, locationId: l.id, quantityChange: -1, unit: 'BOX', reason: 'broken box' }).expect(201);
    expect((await request(app).get(`${api}/inventory/availability?productId=${p.id}&locationId=${l.id}`)).body.data.onHand).toBe(12);
    const bad = await request(app).post(`${api}/inventory/receive`).send({ productId: p.id, locationId: l.id, quantity: 1, unit: 'CRATE' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].field).toBe('unit');
    expect((await request(app).post(`${api}/inventory/adjust`).send({ productId: p.id, locationId: l.id, quantityChange: -1, unitCost: '1', reason: 'r' })).status).toBe(400);
  });
});
