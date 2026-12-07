import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { createCustomer } from '../helpers/factories';
import { truncateAll } from '../setup';

const base = '/api/v1/customers';

beforeEach(truncateAll);

describe('customers', () => {
  it('creates, reads, lists with search, updates and soft deletes', async () => {
    const created = await request(app)
      .post(base)
      .send({ name: 'Asha Rao', email: 'asha@example.test', phone: '+91 98765 43210', city: 'Pune' });
    expect(created.status).toBe(201);
    expect(created.body.data.isActive).toBe(true);
    const id = created.body.data.id as string;

    expect((await request(app).get(`${base}/${id}`)).body.data.name).toBe('Asha Rao');
    for (const term of ['asha', 'example.test', '98765']) {
      expect((await request(app).get(`${base}?search=${encodeURIComponent(term)}`)).body.meta.total).toBe(1);
    }
    expect((await request(app).get(`${base}?search=zzz`)).body.meta.total).toBe(0);

    const updated = await request(app).patch(`${base}/${id}`).send({ name: 'Asha R.', city: null });
    expect(updated.body.data).toMatchObject({ name: 'Asha R.', city: null });

    const deleted = await request(app).delete(`${base}/${id}`);
    expect(deleted.body.data.isActive).toBe(false);
    expect((await request(app).get(`${base}?isActive=false`)).body.meta.total).toBe(1);
    expect((await request(app).get(`${base}/3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d`)).status).toBe(404);
  });

  it('allows many customers without an email but rejects duplicate email in any case', async () => {
    await request(app).post(base).send({ name: 'Walk In 1' }).expect(201);
    await request(app).post(base).send({ name: 'Walk In 2' }).expect(201);
    await request(app).post(base).send({ name: 'Dup', email: 'dup@example.test' }).expect(201);

    const res = await request(app).post(base).send({ name: 'Other', email: 'DUP@Example.Test' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_EMAIL');

    const other = await createCustomer({ email: 'other@example.test' });
    const patch = await request(app).patch(`${base}/${other.id}`).send({ email: 'dup@EXAMPLE.test' });
    expect(patch.status).toBe(409);
    expect(patch.body.error.code).toBe('DUPLICATE_EMAIL');
    expect((await request(app).post(base).send({ name: 'Bad', email: 'nope' })).status).toBe(400);
  });

  it('allows exactly one of two concurrent creations that differ only by email case', async () => {
    const results = await Promise.all([
      request(app).post(base).send({ name: 'A', email: 'race@example.test' }),
      request(app).post(base).send({ name: 'B', email: 'RACE@example.test' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});
