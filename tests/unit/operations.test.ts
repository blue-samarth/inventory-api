import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/envSchema';
import { hashBody } from '../../src/middleware/idempotency';
import { actorOf, describeRequest, redact } from '../../src/middleware/auditLog';
import { backoffMs, signPayload } from '../../src/modules/outbox/outbox.service';
import { createSalesOrderSchema } from '../../src/modules/sales-orders/sales-orders.schema';
import { createProductSchema, createUomSchema, barcodeSchema } from '../../src/modules/products/products.schema';
import { adjustSchema, historyQuerySchema } from '../../src/modules/inventory/inventory.schema';
import { createSalesReturnSchema } from '../../src/modules/sales-returns/sales-returns.schema';
import { recordCountsSchema } from '../../src/modules/stock-counts/stock-counts.schema';
import { Counter, Histogram, normalizeRoute, renderMetrics } from '../../src/observability/metrics';

const id = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';

describe('idempotency and audit helpers', () => {
  it('hashes bodies deterministically', () => {
    expect(hashBody({ a: 1 })).toBe(hashBody({ a: 1 }));
    expect(hashBody({ a: 1 })).not.toBe(hashBody({ a: 2 }));
    expect(hashBody(undefined)).toBe(hashBody({}));
  });

  it('redacts secrets at any depth and leaves other fields', () => {
    const out = redact({ name: 'x', password: 'p', nested: { apiToken: 't', list: [{ secret: 's', ok: 1 }] }, Authorization: 'Bearer z' });
    expect(out).toEqual({ name: 'x', password: '[REDACTED]', nested: { apiToken: '[REDACTED]', list: [{ secret: '[REDACTED]', ok: 1 }] }, Authorization: '[REDACTED]' });
  });

  it('sanitises the claimed actor', () => {
    expect(actorOf(undefined)).toBe('anonymous');
    expect(actorOf('  ')).toBe('anonymous');
    expect(actorOf('alice@example.com')).toBe('alice@example.com');
    expect(actorOf('bob<script>')).toBe('bobscript');
    expect(actorOf('x'.repeat(300))).toHaveLength(100);
    expect(actorOf(['first', 'second'])).toBe('first');
  });

  it('describes a request as action, resource type and id', () => {
    expect(describeRequest('POST', `/api/v1/transfers/${id}/approve?x=1`)).toEqual({
      action: 'POST /api/v1/transfers/:id/approve',
      resourceType: 'transfers',
      resourceId: id,
    });
    expect(describeRequest('POST', '/api/v1/products')).toEqual({ action: 'POST /api/v1/products', resourceType: 'products', resourceId: null });
  });
});

describe('outbox helpers', () => {
  it('signs payloads with HMAC SHA-256', () => {
    const sig = signPayload('secret-secret-secret', '{"a":1}');
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(sig).toBe(signPayload('secret-secret-secret', '{"a":1}'));
    expect(sig).not.toBe(signPayload('other-secret-secret!', '{"a":1}'));
  });

  it('backs off exponentially up to 15 minutes', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(backoffMs(30)).toBe(15 * 60_000);
  });
});

describe('metrics registry', () => {
  it('counts per label set and renders Prometheus text', () => {
    const c = new Counter('test_total', 'help');
    c.inc({ type: 'RECEIPT' });
    c.inc({ type: 'RECEIPT' }, 2);
    c.inc({ type: 'SALE' });
    expect(c.get({ type: 'RECEIPT' })).toBe(3);
    expect(c.render()).toContain('test_total{type="RECEIPT"} 3');
  });

  it('observes histograms into cumulative buckets', () => {
    const h = new Histogram('lat', 'help', [0.1, 1]);
    h.observe({ r: 'a' }, 0.05);
    h.observe({ r: 'a' }, 0.5);
    h.observe({ r: 'a' }, 5);
    const text = h.render().join('\n');
    expect(text).toContain('lat_bucket{r="a",le="0.1"} 1');
    expect(text).toContain('lat_bucket{r="a",le="1"} 2');
    expect(text).toContain('lat_bucket{r="a",le="+Inf"} 3');
    expect(text).toContain('lat_count{r="a"} 3');
  });

  it('normalises ids out of route labels and renders gauges', () => {
    expect(normalizeRoute(`/api/v1/transfers/${id}/approve?x=1`)).toBe('/api/v1/transfers/:id/approve');
    expect(normalizeRoute('/api/v1/products/barcode/ABC12345')).toBe('/api/v1/products/barcode/:code');
    const text = renderMetrics([{ name: 'database_up', help: 'h', value: 1 }]);
    expect(text).toContain('database_up 1');
    expect(text).toContain('http_requests_total');
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('env: outbox and timeouts', () => {
  const base = { DATABASE_URL: 'postgres://x' };
  it('requires a strong secret whenever a webhook URL is set', () => {
    expect(parseEnv({ ...base, OUTBOX_WEBHOOK_URL: 'https://hooks.example.com/in' }).success).toBe(false);
    expect(parseEnv({ ...base, OUTBOX_WEBHOOK_URL: 'https://hooks.example.com/in', OUTBOX_WEBHOOK_SECRET: 'short' }).success).toBe(false);
    expect(parseEnv({ ...base, OUTBOX_WEBHOOK_URL: 'https://hooks.example.com/in', OUTBOX_WEBHOOK_SECRET: 'x'.repeat(16) }).success).toBe(true);
    expect(parseEnv({ ...base, OUTBOX_WEBHOOK_URL: '' }).success).toBe(true);
    expect(parseEnv({ ...base, OUTBOX_WEBHOOK_URL: 'not a url', OUTBOX_WEBHOOK_SECRET: 'x'.repeat(16) }).success).toBe(false);
  });

  it('validates the request timeout and jobs flag', () => {
    expect(parseEnv({ ...base, REQUEST_TIMEOUT_MS: '500' }).success).toBe(false);
    expect(parseEnv({ ...base, REQUEST_TIMEOUT_MS: '45000', JOBS_ENABLED: 'false' })).toMatchObject({ success: true, data: { REQUEST_TIMEOUT_MS: 45000, JOBS_ENABLED: false } });
  });
});

describe('request schemas added in this pass', () => {
  it('products: barcode, variants and attributes', () => {
    const ok = createProductSchema.safeParse({ sku: 'tee-m', name: 'T', categoryId: id, brandId: id, unitPrice: 1, costPrice: 1, barcode: '5901234123457', parentId: id, variantAttributes: { size: 'M', weight: 2 } });
    expect(ok.success).toBe(true);
    expect(barcodeSchema.safeParse('abc').success).toBe(false);
    expect(barcodeSchema.safeParse('has space').success).toBe(false);
    expect(createProductSchema.safeParse({ sku: 'tee-m', name: 'T', categoryId: id, brandId: id, unitPrice: 1, costPrice: 1, variantAttributes: { a: { nested: 1 } } }).success).toBe(false);
  });

  it('units: factor must be at least 2 and units are upper-cased', () => {
    expect(createUomSchema.parse({ unit: ' box ', factor: 12 })).toEqual({ unit: 'BOX', factor: 12 });
    expect(createUomSchema.safeParse({ unit: 'BOX', factor: 1 }).success).toBe(false);
    expect(createUomSchema.safeParse({ unit: 'BOX', factor: 2.5 }).success).toBe(false);
  });

  it('sales orders: discount and tax rate', () => {
    const items = [{ productId: id, quantity: 1 }];
    const base = { locationId: id, items };
    expect(createSalesOrderSchema.safeParse({ ...base, discountAmount: '5.00', taxRate: '8.25' }).success).toBe(true);
    expect(createSalesOrderSchema.safeParse({ ...base, taxRate: 100 }).success).toBe(true);
    expect(createSalesOrderSchema.safeParse({ ...base, taxRate: 100.5 }).success).toBe(false);
    expect(createSalesOrderSchema.safeParse({ ...base, taxRate: '1.234' }).success).toBe(false);
    expect(createSalesOrderSchema.safeParse({ ...base, taxRate: -1 }).success).toBe(false);
    expect(createSalesOrderSchema.safeParse({ ...base, discountAmount: '-1' }).success).toBe(false);
  });

  it('adjustments: unitCost only on increases', () => {
    const base = { productId: id, locationId: id, reason: 'r' };
    expect(adjustSchema.safeParse({ ...base, quantityChange: 5, unitCost: '2.50' }).success).toBe(true);
    expect(adjustSchema.safeParse({ ...base, quantityChange: -5, unitCost: '2.50' }).success).toBe(false);
    expect(adjustSchema.safeParse({ ...base, quantityChange: -5 }).success).toBe(true);
  });

  it('history: cursor mode', () => {
    expect(historyQuerySchema.parse({}).mode).toBe('offset');
    expect(historyQuerySchema.parse({ cursor: 'abc', limit: '5' })).toMatchObject({ cursor: 'abc', limit: 5 });
    expect(historyQuerySchema.safeParse({ mode: 'stream' }).success).toBe(false);
  });

  it('returns and counts', () => {
    expect(createSalesReturnSchema.safeParse({ items: [{ productId: id, quantity: 1, restock: true }] }).success).toBe(true);
    expect(createSalesReturnSchema.safeParse({ items: [{ productId: id, quantity: 1 }] }).success).toBe(false);
    expect(createSalesReturnSchema.safeParse({ items: [{ productId: id, quantity: 1, restock: true }, { productId: id, quantity: 2, restock: false }] }).success).toBe(false);
    expect(recordCountsSchema.safeParse({ items: [{ productId: id, countedQuantity: 0 }] }).success).toBe(true);
    expect(recordCountsSchema.safeParse({ items: [{ productId: id, countedQuantity: -1 }] }).success).toBe(false);
  });
});
