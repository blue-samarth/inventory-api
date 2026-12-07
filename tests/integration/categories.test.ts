import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { truncateAll } from '../setup';

const base = '/api/v1/categories';
const name = 'Electronics';

beforeEach(truncateAll);

describe('categories', () => {
  it('creates, reads, lists, updates and soft deletes', async () => {
    const created = await request(app).post(base).send({ name, description: 'desc' });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;

    expect((await request(app).get(`${base}/${id}`)).body.data.name).toBe(name);

    const list = await request(app).get(`${base}?search=${name.slice(0, 3).toLowerCase()}&isActive=true`);
    expect(list.body.meta).toEqual({ page: 1, limit: 20, total: 1 });

    const updated = await request(app).patch(`${base}/${id}`).send({ name: 'Renamed' });
    expect(updated.body.data.name).toBe('Renamed');

    const deleted = await request(app).delete(`${base}/${id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.isActive).toBe(false);
  });

  it('allows exactly one of two concurrent creations that differ only by case', async () => {
    const results = await Promise.all([
      request(app).post(base).send({ name: 'Phones' }),
      request(app).post(base).send({ name: 'phones' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body.error.code).toBe('DUPLICATE_NAME');
    expect(await prisma.category.count()).toBe(1);
  });

  it('rejects duplicate name (case-insensitive)', async () => {
    await request(app).post(base).send({ name }).expect(201);
    const res = await request(app).post(base).send({ name: name.toUpperCase() });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_NAME');
  });
});
