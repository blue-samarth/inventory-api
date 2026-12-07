import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app';
import { healthRepository } from '../../src/modules/health/health.repository';

afterEach(() => vi.restoreAllMocks());

describe('health endpoints', () => {
  it('/health/live is 200 without a database check', async () => {
    const spy = vi.spyOn(healthRepository, 'pingDatabase');
    const res = await request(app).get('/health/live');
    expect(res.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  it('/health/ready and /health are 200 when the database answers', async () => {
    for (const path of ['/health/ready', '/health']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
    }
  });

  it('/health/ready is 503 when the database is down, while /health/live stays 200', async () => {
    vi.spyOn(healthRepository, 'pingDatabase').mockRejectedValue(new Error('connection refused'));
    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.body).toMatchObject({ status: 'error', database: 'down' });
    expect((await request(app).get('/health/live')).status).toBe(200);
  });
});
