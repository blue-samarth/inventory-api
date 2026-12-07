import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { truncateAll } from './setup';

async function seedRefs() {
  const category = (await request(app).post('/api/v1/categories').send({ name: 'Electronics' })).body.data;
  const brand = (await request(app).post('/api/v1/brands').send({ name: 'Acme' })).body.data;
  return { categoryId: category.id as string, brandId: brand.id as string };
}

function payload(refs: { categoryId: string; brandId: string }, overrides: Record<string, unknown> = {}) {
  return { sku: 'sku-001', name: 'Widget', unitPrice: 19.99, costPrice: '12.50', ...refs, ...overrides };
}

beforeEach(truncateAll);

describe('products', () => {
  it('creates a product', async () => {
    const refs = await seedRefs();
    const res = await request(app).post('/api/v1/products').send(payload(refs));
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({ sku: 'SKU-001', unitPrice: '19.99', costPrice: '12.5', reorderLevel: 0, unit: 'PCS', isActive: true });
    expect(res.body.data.category.name).toBe('Electronics');
  });

  it('rejects duplicate SKU including different casing', async () => {
    const refs = await seedRefs();
    await request(app).post('/api/v1/products').send(payload(refs)).expect(201);
    const res = await request(app).post('/api/v1/products').send(payload(refs, { sku: 'Sku-001' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_SKU');
  });

  it('rejects invalid payload with field details', async () => {
    const refs = await seedRefs();
    const res = await request(app).post('/api/v1/products').send(payload(refs, { sku: 'a!', unitPrice: -5 }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['sku', 'unitPrice']));
  });

  it('rejects non-existent and inactive category', async () => {
    const refs = await seedRefs();
    const missing = await request(app)
      .post('/api/v1/products')
      .send(payload(refs, { categoryId: '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d' }));
    expect(missing.status).toBe(400);
    expect(missing.body.error.details[0].field).toBe('categoryId');

    await request(app).delete(`/api/v1/categories/${refs.categoryId}`).expect(200);
    const inactive = await request(app).post('/api/v1/products').send(payload(refs));
    expect(inactive.status).toBe(400);
  });

  it('lists with pagination and filters', async () => {
    const refs = await seedRefs();
    const other = (await request(app).post('/api/v1/categories').send({ name: 'Toys' })).body.data.id;
    for (let i = 1; i <= 3; i++) {
      await request(app).post('/api/v1/products').send(payload(refs, { sku: `ELEC-${i}`, name: `Gadget ${i}` })).expect(201);
    }
    await request(app).post('/api/v1/products').send(payload({ ...refs, categoryId: other }, { sku: 'TOY-1', name: 'Robot' })).expect(201);

    const page = await request(app).get('/api/v1/products?page=2&limit=3');
    expect(page.body.meta).toEqual({ page: 2, limit: 3, total: 4 });
    expect(page.body.data).toHaveLength(1);

    expect((await request(app).get('/api/v1/products?search=robot')).body.meta.total).toBe(1);
    expect((await request(app).get('/api/v1/products?search=elec-2')).body.meta.total).toBe(1);
    expect((await request(app).get(`/api/v1/products?categoryId=${other}`)).body.meta.total).toBe(1);
    expect((await request(app).get(`/api/v1/products?brandId=${refs.brandId}`)).body.meta.total).toBe(4);
    expect((await request(app).get('/api/v1/products?isActive=false')).body.meta.total).toBe(0);
    expect((await request(app).get('/api/v1/products?limit=101')).status).toBe(400);
  });

  it('gets by id with category and brand, 404 when missing', async () => {
    const refs = await seedRefs();
    const created = (await request(app).post('/api/v1/products').send(payload(refs))).body.data;
    const res = await request(app).get(`/api/v1/products/${created.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.brand.name).toBe('Acme');
    expect((await request(app).get('/api/v1/products/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d')).status).toBe(404);
  });

  it('updates a product', async () => {
    const refs = await seedRefs();
    const created = (await request(app).post('/api/v1/products').send(payload(refs))).body.data;
    const res = await request(app).patch(`/api/v1/products/${created.id}`).send({ name: 'Widget 2', unitPrice: '25', reorderLevel: 5 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Widget 2', unitPrice: '25', reorderLevel: 5, sku: 'SKU-001' });
  });

  it('keeps SKU immutable', async () => {
    const refs = await seedRefs();
    const created = (await request(app).post('/api/v1/products').send(payload(refs))).body.data;
    const res = await request(app).patch(`/api/v1/products/${created.id}`).send({ sku: 'NEW-SKU' });
    expect(res.status).toBe(400);
    const after = await request(app).get(`/api/v1/products/${created.id}`);
    expect(after.body.data.sku).toBe('SKU-001');
  });

  it('soft deletes a product', async () => {
    const refs = await seedRefs();
    const created = (await request(app).post('/api/v1/products').send(payload(refs))).body.data;
    const res = await request(app).delete(`/api/v1/products/${created.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(false);
    expect((await request(app).get(`/api/v1/products/${created.id}`)).body.data.isActive).toBe(false);
  });

  it('cannot delete a category or brand with active products, but can after product is deleted', async () => {
    const refs = await seedRefs();
    const created = (await request(app).post('/api/v1/products').send(payload(refs))).body.data;
    const blocked = await request(app).delete(`/api/v1/categories/${refs.categoryId}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('CATEGORY_IN_USE');
    expect((await request(app).delete(`/api/v1/brands/${refs.brandId}`)).status).toBe(409);

    await request(app).delete(`/api/v1/products/${created.id}`).expect(200);
    const ok = await request(app).delete(`/api/v1/categories/${refs.categoryId}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.isActive).toBe(false);
  });
});
