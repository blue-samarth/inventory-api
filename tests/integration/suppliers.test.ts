import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { createSupplier } from '../helpers/factories';
import { seedPurchaseOrder } from '../helpers/procurement';
import { truncateAll } from '../setup';

const base = '/api/v1/suppliers';

beforeEach(truncateAll);

describe('suppliers', () => {
  it('creates (code uppercased), reads, lists with search, updates and soft deletes', async () => {
    const created = await request(app)
      .post(base)
      .send({ code: 'acme-1', name: 'Acme Trading', email: 'sales@acme.test', city: 'Pune' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ code: 'ACME-1', isActive: true });
    const id = created.body.data.id as string;

    expect((await request(app).get(`${base}/${id}`)).body.data.name).toBe('Acme Trading');
    for (const term of ['acme-1', 'trading', 'sales@acme']) {
      expect((await request(app).get(`${base}?search=${term}`)).body.meta.total).toBe(1);
    }
    expect((await request(app).get(`${base}?search=nomatch`)).body.meta.total).toBe(0);
    expect((await request(app).get(`${base}?isActive=false`)).body.meta.total).toBe(0);

    const updated = await request(app).patch(`${base}/${id}`).send({ name: 'Acme Ltd', phone: '+91 99999 00000' });
    expect(updated.body.data).toMatchObject({ name: 'Acme Ltd', phone: '+91 99999 00000' });

    const deleted = await request(app).delete(`${base}/${id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.isActive).toBe(false);
    expect((await request(app).get(`${base}?isActive=false`)).body.meta.total).toBe(1);
  });

  it('keeps code immutable and validates fields', async () => {
    const s = await createSupplier({ code: 'SUP-X' });
    expect((await request(app).patch(`${base}/${s.id}`).send({ code: 'NEW-CODE' })).status).toBe(400);
    const bad = await request(app).post(base).send({ code: 'a', name: 'X', email: 'not-an-email' });
    expect(bad.status).toBe(400);
    const fields = bad.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['code', 'email']));
  });

  it('rejects duplicate code and duplicate name in any case', async () => {
    await request(app).post(base).send({ code: 'DUP-1', name: 'Dup Supplier' }).expect(201);
    const code = await request(app).post(base).send({ code: 'dup-1', name: 'Other Name' });
    expect(code.status).toBe(409);
    expect(code.body.error.code).toBe('DUPLICATE_CODE');
    const name = await request(app).post(base).send({ code: 'DUP-2', name: 'DUP SUPPLIER' });
    expect(name.status).toBe(409);
    expect(name.body.error.code).toBe('DUPLICATE_NAME');
  });

  it('blocks deactivation while open purchase orders exist', async () => {
    const { supplier, po } = await seedPurchaseOrder({ quantities: [1] });
    const blocked = await request(app).delete(`${base}/${supplier.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('SUPPLIER_HAS_OPEN_ORDERS');
    expect((await request(app).patch(`${base}/${supplier.id}`).send({ isActive: false })).status).toBe(409);

    await request(app).post(`/api/v1/purchase-orders/${po.id}/cancel`).send({}).expect(200);
    expect((await request(app).delete(`${base}/${supplier.id}`)).status).toBe(200);
  });
});
