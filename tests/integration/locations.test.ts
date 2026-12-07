import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { truncateAll } from '../setup';

beforeEach(truncateAll);

const store = { code: 'st-01', name: 'Main Store', type: 'STORE', city: 'Pune' };
const warehouse = { code: 'WH-01', name: 'Central Warehouse', type: 'WAREHOUSE' };

describe('locations', () => {
  it('creates STORE and WAREHOUSE locations (code uppercased)', async () => {
    const a = await request(app).post('/api/v1/locations').send(store);
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({ code: 'ST-01', type: 'STORE', isActive: true });
    const b = await request(app).post('/api/v1/locations').send(warehouse);
    expect(b.status).toBe(201);
    expect(b.body.data.type).toBe('WAREHOUSE');
  });

  it('rejects duplicate code', async () => {
    await request(app).post('/api/v1/locations').send(store).expect(201);
    const res = await request(app).post('/api/v1/locations').send({ ...warehouse, code: 'ST-01' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_CODE');
  });

  it('rejects invalid type', async () => {
    const res = await request(app).post('/api/v1/locations').send({ ...store, type: 'KIOSK' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].field).toBe('type');
  });

  it('deactivates and activates idempotently', async () => {
    const id = (await request(app).post('/api/v1/locations').send(store)).body.data.id;
    for (let i = 0; i < 2; i++) {
      const res = await request(app).patch(`/api/v1/locations/${id}/deactivate`);
      expect(res.status).toBe(200);
      expect(res.body.data.isActive).toBe(false);
    }
    for (let i = 0; i < 2; i++) {
      const res = await request(app).patch(`/api/v1/locations/${id}/activate`);
      expect(res.status).toBe(200);
      expect(res.body.data.isActive).toBe(true);
    }
  });

  it('keeps type immutable but allows other updates', async () => {
    const id = (await request(app).post('/api/v1/locations').send(store)).body.data.id;
    expect((await request(app).patch(`/api/v1/locations/${id}`).send({ type: 'WAREHOUSE' })).status).toBe(400);
    const ok = await request(app).patch(`/api/v1/locations/${id}`).send({ name: 'Renamed' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ name: 'Renamed', type: 'STORE' });
  });

  it('filters list by type and status', async () => {
    await request(app).post('/api/v1/locations').send(store).expect(201);
    const wh = (await request(app).post('/api/v1/locations').send(warehouse)).body.data.id;
    await request(app).patch(`/api/v1/locations/${wh}/deactivate`).expect(200);

    expect((await request(app).get('/api/v1/locations')).body.meta.total).toBe(2);
    const byType = await request(app).get('/api/v1/locations?type=STORE');
    expect(byType.body.data.map((l: { code: string }) => l.code)).toEqual(['ST-01']);
    const inactive = await request(app).get('/api/v1/locations?isActive=false');
    expect(inactive.body.data.map((l: { code: string }) => l.code)).toEqual(['WH-01']);
    expect((await request(app).get('/api/v1/locations?search=pune')).body.meta.total).toBe(1);
    expect((await request(app).get('/api/v1/locations?type=BAD')).status).toBe(400);
  });
});
