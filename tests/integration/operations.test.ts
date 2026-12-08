import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, buildApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';
import { startJobs, jobs } from '../../src/jobs/scheduler';
import { healthRepository } from '../../src/modules/health/health.repository';
import { inventoryService } from '../../src/modules/inventory/inventory.service';
import { reconciliationService } from '../../src/modules/inventory/reconciliation.service';
import { MAX_ATTEMPTS, outboxService, signPayload } from '../../src/modules/outbox/outbox.service';
import { metrics } from '../../src/observability/metrics';
import { runInTransaction } from '../../src/shared/utils/transaction';
import { createLocation, createProduct } from '../helpers/factories';
import { seedPaidOrder, orderAction } from '../helpers/sales';
import { seedPurchaseOrder, receive } from '../helpers/procurement';
import { action, seedTransfer, receiveLines } from '../helpers/transfers';
import { truncateAll } from '../setup';

const api = '/api/v1';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function eventually<T>(fn: () => Promise<T | null | undefined | false>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('condition not met in time');
    await sleep(25);
  }
}
const config = { NODE_ENV: 'test' as const, CORS_ORIGINS: undefined, TRUST_PROXY: undefined, RATE_LIMIT_MAX: 0, RATE_LIMIT_WINDOW_MS: 60_000, ENABLE_DOCS: false, REQUEST_TIMEOUT_MS: 30_000 };

beforeEach(truncateAll);
afterEach(() => vi.restoreAllMocks());

describe('audit log', () => {
  it('records successful mutations with actor, action, resource and request', async () => {
    const res = await request(app).post(`${api}/categories`).set('X-Actor', 'alice@example.com').set('x-request-id', 'req-123').send({ name: 'Audited' }).expect(201);
    const row = await eventually(() => prisma.auditLog.findFirst({ where: { resourceType: 'categories' } }));
    expect(row).toMatchObject({ actor: 'alice@example.com', action: 'POST /api/v1/categories', resourceId: res.body.data.id, requestId: 'req-123', statusCode: 201 });
    expect(row.changes).toEqual({ request: { name: 'Audited' } });
  });

  it('defaults the actor, records id-based actions, and ignores reads and failed calls', async () => {
    await request(app).get(`${api}/categories`).expect(200);
    await request(app).post(`${api}/categories`).send({}).expect(400);
    const cat = (await request(app).post(`${api}/categories`).send({ name: 'C1' }).expect(201)).body.data;
    await request(app).patch(`${api}/categories/${cat.id}`).send({ description: 'd' }).expect(200);
    await eventually(async () => (await prisma.auditLog.count()) >= 2);
    await sleep(100);
    const rows = await prisma.auditLog.findMany({ orderBy: { seq: 'asc' } });
    expect(rows.map((r) => r.action)).toEqual(['POST /api/v1/categories', 'PATCH /api/v1/categories/:id']);
    expect(rows.every((r) => r.actor === 'anonymous')).toBe(true);
    expect(rows[1]!.resourceId).toBe(cat.id);
  });

  it('an idempotent replay is not audited twice', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const body = { productId: p.id, locationId: l.id, quantity: 2 };
    await request(app).post(`${api}/inventory/receive`).set('Idempotency-Key', 'audit-1').send(body).expect(201);
    await request(app).post(`${api}/inventory/receive`).set('Idempotency-Key', 'audit-1').send(body).expect(201);
    await eventually(async () => (await prisma.auditLog.count()) >= 1);
    await sleep(150);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it('lists with filters and keyset (cursor) pagination, newest first', async () => {
    for (let i = 0; i < 5; i++) await request(app).post(`${api}/categories`).set('X-Actor', 'bob').send({ name: `Cat ${i}` }).expect(201);
    await request(app).post(`${api}/brands`).set('X-Actor', 'carol').send({ name: 'Brand' }).expect(201);
    await eventually(async () => (await prisma.auditLog.count()) === 6);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `${api}/audit-logs?limit=2&resourceType=categories${cursor ? `&cursor=${cursor}` : ''}`;
      const res = await request(app).get(url).expect(200);
      expect(res.body.meta.limit).toBe(2);
      expect(res.body.meta.total).toBeUndefined();
      seen.push(...res.body.data.map((r: { id: string }) => r.id));
      cursor = res.body.meta.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(5);
    const all = await prisma.auditLog.findMany({ where: { resourceType: 'categories' }, orderBy: { seq: 'desc' } });
    expect(seen).toEqual(all.map((r) => r.id));

    const byActor = await request(app).get(`${api}/audit-logs?actor=carol`).expect(200);
    expect(byActor.body.data).toHaveLength(1);
    expect(byActor.body.data[0]).not.toHaveProperty('seq');
    expect((await request(app).get(`${api}/audit-logs?cursor=garbage`)).status).toBe(400);
  });
});

describe('cursor pagination of the stock ledger', () => {
  it('walks the whole history without gaps or duplicates and omits the total', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    for (let i = 0; i < 7; i++) await request(app).post(`${api}/inventory/receive`).send({ productId: p.id, locationId: l.id, quantity: 1 }).expect(201);
    const first = await request(app).get(`${api}/inventory/history?mode=cursor&limit=3`).expect(200);
    expect(first.body.meta).toEqual({ limit: 3, nextCursor: expect.any(String) });
    const ids: string[] = first.body.data.map((r: { id: string }) => r.id);
    let cursor: string | null = first.body.meta.nextCursor;
    while (cursor) {
      const next = await request(app).get(`${api}/inventory/history?limit=3&cursor=${cursor}`).expect(200);
      ids.push(...next.body.data.map((r: { id: string }) => r.id));
      cursor = next.body.meta.nextCursor;
    }
    const all = await prisma.inventoryTransaction.findMany({ orderBy: { seq: 'desc' } });
    expect(ids).toEqual(all.map((r) => r.id));
    expect(first.body.data[0]).not.toHaveProperty('seq');
    // offset mode is unchanged
    expect((await request(app).get(`${api}/inventory/history?limit=3`)).body.meta).toEqual({ page: 1, limit: 3, total: 7 });
  });
});

describe('metrics, timeouts and health', () => {
  it('exposes Prometheus metrics including database and outbox gauges', async () => {
    await request(app).get(`${api}/products`).expect(200);
    const res = await request(app).get('/metrics').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toContain('database_up 1');
    expect(res.text).toContain('outbox_events_pending 0');
    expect(res.text).toMatch(/http_requests_total\{method="GET",route="\/api\/v1\/products",status="200"\} \d+/);
    expect(res.text).toContain('http_request_duration_seconds_bucket');
  });

  it('reports the database as down in metrics when it does not answer', async () => {
    vi.spyOn(healthRepository, 'pingDatabase').mockRejectedValue(new Error('down'));
    expect((await request(app).get('/metrics').expect(200)).text).toContain('database_up 0');
  });

  it('answers 503 REQUEST_TIMEOUT when a request runs too long', async () => {
    const slow = buildApp({ ...config, REQUEST_TIMEOUT_MS: 40 });
    vi.spyOn(healthRepository, 'pingDatabase').mockImplementation(async () => {
      await sleep(200);
    });
    const before = metrics.httpTimeouts.get();
    const res = await request(slow).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('REQUEST_TIMEOUT');
    expect(metrics.httpTimeouts.get()).toBe(before + 1);
  });

  it('keeps the idempotency claim after a timeout so the retry cannot duplicate the work', async () => {
    const slow = buildApp({ ...config, REQUEST_TIMEOUT_MS: 40 });
    const [p, l] = [await createProduct(), await createLocation()];
    const original = inventoryService.receive.bind(inventoryService);
    vi.spyOn(inventoryService, 'receive').mockImplementation(async (input) => {
      await sleep(200);
      return original(input);
    });
    const body = { productId: p.id, locationId: l.id, quantity: 9 };
    const first = await request(slow).post(`${api}/inventory/receive`).set('Idempotency-Key', 'slow-1').send(body);
    expect(first.status).toBe(503);
    // while the work is unfinished a retry is refused, never run a second time
    const during = await request(app).post(`${api}/inventory/receive`).set('Idempotency-Key', 'slow-1').send(body);
    expect(during.status).toBe(409);
    expect(during.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    await eventually(async () => (await prisma.inventory.count()) === 1);
    const retry = await eventually(async () => {
      const r = await request(app).post(`${api}/inventory/receive`).set('Idempotency-Key', 'slow-1').send(body);
      return r.status === 201 ? r : null;
    });
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect((await prisma.inventory.findFirstOrThrow()).quantityOnHand).toBe(9);
    expect(await prisma.inventoryTransaction.count()).toBe(1);
  });
});

describe('outbox', () => {
  let received: { headers: IncomingMessage['headers']; body: string }[] = [];
  let status = 200;
  let server: ReturnType<typeof createServer>;
  const enable = async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.statusCode = status;
        res.end('ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    env.OUTBOX_WEBHOOK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
    env.OUTBOX_WEBHOOK_SECRET = 'unit-test-secret-0123456789';
  };
  beforeEach(() => {
    received = [];
    status = 200;
  });
  afterEach(async () => {
    delete env.OUTBOX_WEBHOOK_URL;
    delete env.OUTBOX_WEBHOOK_SECRET;
    if (server?.listening) await new Promise((r) => server.close(r));
  });

  it('records nothing when no webhook target is configured', async () => {
    await runInTransaction((tx) => outboxService.emit(tx, 'x.y', { a: 1 }, 'k'));
    expect(await prisma.outboxEvent.count()).toBe(0);
  });

  it('commits with the business transaction, rolls back with it, and dedupes by key', async () => {
    await enable();
    await expect(
      runInTransaction(async (tx) => {
        await outboxService.emit(tx, 'x.rolled_back', { a: 1 }, 'rb');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await prisma.outboxEvent.count()).toBe(0);
    await runInTransaction((tx) => outboxService.emit(tx, 'x.once', { a: 1 }, 'same'));
    await runInTransaction((tx) => outboxService.emit(tx, 'x.once', { a: 1 }, 'same'));
    await runInTransaction((tx) => outboxService.emit(tx, 'x.free', { a: 2 }));
    await runInTransaction((tx) => outboxService.emit(tx, 'x.free', { a: 2 }));
    expect(await prisma.outboxEvent.count({ where: { type: 'x.once' } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { type: 'x.free' } })).toBe(2);
  });

  it('is fed by receipts, transfers, fulfilment and stock counts', async () => {
    await enable();
    const po = await seedPurchaseOrder({ quantities: [5], submit: true });
    await receive(po.po.id, [{ purchaseOrderItemId: po.itemIds[0]!, quantity: 5 }]).then((r) => expect(r.status).toBe(201));
    const t = await seedTransfer({ stock: [4], quantities: [2] });
    await action(t.transfer.id, 'approve').expect(200);
    await action(t.transfer.id, 'dispatch').expect(200);
    await receiveLines(t.transfer.id, [{ productId: t.products[0]!.id, quantityReceived: 2 }]).expect(200);
    const sale = await seedPaidOrder({ stock: [3], quantities: [1] });
    await orderAction(sale.order.id, 'fulfil').expect(200);
    const count = (await request(app).post(`${api}/stock-counts`).send({ locationId: sale.location.id }).expect(201)).body.data;
    await request(app).post(`${api}/stock-counts/${count.id}/counts`).send({ items: [{ productId: sale.products[0]!.id, countedQuantity: 1 }] }).expect(200);
    await request(app).post(`${api}/stock-counts/${count.id}/post`).expect(200);
    const types = (await prisma.outboxEvent.findMany({ orderBy: { seq: 'asc' } })).map((e) => e.type);
    expect(types).toEqual(['goods_receipt.created', 'transfer.received', 'sales_order.fulfilled', 'stock_count.posted']);
  });

  it('delivers once even when two workers run at the same time', async () => {
    await enable();
    for (let i = 0; i < 6; i++) await runInTransaction((tx) => outboxService.emit(tx, 'x.n', { i }, `n${i}`));
    const calls = new Map<string, number>();
    const deliver = async (e: { id: string }) => {
      await sleep(20);
      calls.set(e.id, (calls.get(e.id) ?? 0) + 1);
    };
    const [a, b] = await Promise.all([outboxService.processBatch(deliver), outboxService.processBatch(deliver)]);
    expect(a.delivered + b.delivered).toBe(6);
    expect([...calls.values()].every((n) => n === 1)).toBe(true);
    expect(await prisma.outboxEvent.count({ where: { status: 'DELIVERED' } })).toBe(6);
  });

  it('retries failures with backoff and parks the event after the last attempt', async () => {
    await enable();
    await runInTransaction((tx) => outboxService.emit(tx, 'x.flaky', { a: 1 }, 'flaky'));
    const fail = async () => {
      throw new Error('receiver down');
    };
    expect(await outboxService.processBatch(fail)).toEqual({ delivered: 0, failed: 1 });
    const afterFirst = await prisma.outboxEvent.findFirstOrThrow();
    expect(afterFirst).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'receiver down' });
    expect(afterFirst.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(await outboxService.processBatch(fail)).toEqual({ delivered: 0, failed: 0 }); // not due yet

    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      await prisma.outboxEvent.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      await outboxService.processBatch(fail);
    }
    expect(await prisma.outboxEvent.findFirstOrThrow()).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS });
    await prisma.outboxEvent.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    expect(await outboxService.processBatch(async () => undefined)).toEqual({ delivered: 0, failed: 0 }); // dead events stay dead
  });

  it('posts a signed webhook that the receiver can verify and deduplicate', async () => {
    await enable();
    await runInTransaction((tx) => outboxService.emit(tx, 'demo.created', { hello: 'world' }, 'demo-1'));
    expect(await outboxService.processBatch()).toEqual({ delivered: 1, failed: 0 });
    expect(received).toHaveLength(1);
    const { headers, body } = received[0]!;
    const event = await prisma.outboxEvent.findFirstOrThrow();
    expect(headers['x-event-id']).toBe(event.id);
    expect(headers['x-event-type']).toBe('demo.created');
    expect(headers['x-signature']).toBe(signPayload(env.OUTBOX_WEBHOOK_SECRET!, body));
    expect(JSON.parse(body)).toEqual({ id: event.id, type: 'demo.created', data: { hello: 'world' } });
  });

  it('treats a non-2xx response as a failed delivery', async () => {
    await enable();
    status = 500;
    await runInTransaction((tx) => outboxService.emit(tx, 'demo.created', {}, 'demo-2'));
    expect(await outboxService.processBatch()).toEqual({ delivered: 0, failed: 1 });
    expect((await prisma.outboxEvent.findFirstOrThrow()).lastError).toBe('Webhook responded 500');
  });
});

describe('background jobs', () => {
  it('registers delivery, purge and reconciliation jobs', () => {
    expect(jobs.map((j) => j.name)).toEqual(['outbox-delivery', 'idempotency-purge', 'inventory-reconciliation']);
  });

  it('runs jobs on their interval without overlapping themselves, and stops cleanly', async () => {
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    const stop = startJobs([
      {
        name: 'slow',
        everyMs: 10,
        run: async () => {
          active++;
          maxActive = Math.max(maxActive, active);
          runs++;
          await sleep(60);
          active--;
        },
      },
    ]);
    await sleep(260);
    stop();
    const stopped = runs;
    await sleep(120);
    expect(runs).toBe(stopped);
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(maxActive).toBe(1);
  });

  it('a failing job is counted and does not stop the scheduler', async () => {
    const before = metrics.jobRuns.get({ job: 'bad', result: 'error' });
    let runs = 0;
    const stop = startJobs([{ name: 'bad', everyMs: 15, run: async () => { runs++; throw new Error('x'); } }]);
    await sleep(120);
    stop();
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(metrics.jobRuns.get({ job: 'bad', result: 'error' })).toBeGreaterThanOrEqual(before + 2);
  });

  it('the reconciliation job finds rows that were changed behind the ledger and counts them', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    await request(app).post(`${api}/inventory/receive`).send({ productId: p.id, locationId: l.id, quantity: 3 }).expect(201);
    expect(await reconciliationService.scanAll()).toEqual([]);
    await prisma.$executeRaw`UPDATE "Inventory" SET "quantityOnHand" = 9`;
    const before = metrics.reconciliationMismatches.get();
    const found = await reconciliationService.scanAll(1);
    expect(found).toHaveLength(1);
    expect(metrics.reconciliationMismatches.get()).toBe(before + 1);
  });

  it('the idempotency purge job removes only expired keys', async () => {
    await prisma.idempotencyKey.create({ data: { key: 'old', scope: 's', requestHash: 'h', createdAt: new Date(Date.now() - 48 * 3600_000) } });
    await prisma.idempotencyKey.create({ data: { key: 'new', scope: 's', requestHash: 'h' } });
    await jobs.find((j) => j.name === 'idempotency-purge')!.run();
    expect((await prisma.idempotencyKey.findMany()).map((k) => k.key)).toEqual(['new']);
  });

  it('takes over a stale IN_PROGRESS claim from a crashed request, but not a fresh one', async () => {
    const [p, l] = [await createProduct(), await createLocation()];
    const body = { productId: p.id, locationId: l.id, quantity: 4 };
    const { hashBody } = await import('../../src/middleware/idempotency');
    const scope = `POST ${api}/inventory/receive`;
    await prisma.idempotencyKey.create({ data: { key: 'crashed', scope, requestHash: hashBody(body) } });
    expect((await request(app).post(`${api}/inventory/receive`).set('Idempotency-Key', 'crashed').send(body)).status).toBe(409);
    await prisma.idempotencyKey.updateMany({ data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
    expect((await request(app).post(`${api}/inventory/receive`).set('Idempotency-Key', 'crashed').send(body)).status).toBe(201);
    expect((await prisma.inventory.findFirstOrThrow()).quantityOnHand).toBe(4);
  });
});
