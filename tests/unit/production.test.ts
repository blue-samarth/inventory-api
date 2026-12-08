import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildApp, type AppConfig } from '../../src/app';
import { parseEnv, parseOrigins, parseTrustProxy } from '../../src/config/envSchema';
import { createLogger } from '../../src/config/logger';

const base: AppConfig = {
  NODE_ENV: 'production',
  CORS_ORIGINS: 'https://app.example.com, https://admin.example.com/',
  TRUST_PROXY: undefined,
  RATE_LIMIT_MAX: 0,
  RATE_LIMIT_WINDOW_MS: 60_000,
  ENABLE_DOCS: false,
  REQUEST_TIMEOUT_MS: 30_000,
};
const appWith = (over: Partial<AppConfig> = {}) => buildApp({ ...base, ...over });

describe('production env validation', () => {
  const ok = { NODE_ENV: 'production', DATABASE_URL: 'postgres://x', CORS_ORIGINS: 'https://a.example.com' };

  it('accepts a complete production environment and applies defaults', () => {
    const r = parseEnv(ok);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).toMatchObject({ RATE_LIMIT_MAX: 300, DB_POOL_MAX: 10, DB_STATEMENT_TIMEOUT_MS: 30000, ENABLE_DOCS: false, LOG_LEVEL: 'info' });
    }
  });

  it('requires DATABASE_URL and CORS_ORIGINS, and rejects wildcards', () => {
    expect(parseEnv({ ...ok, DATABASE_URL: undefined }).success).toBe(false);
    expect(parseEnv({ ...ok, CORS_ORIGINS: undefined }).success).toBe(false);
    expect(parseEnv({ ...ok, CORS_ORIGINS: '  ' }).success).toBe(false);
    expect(parseEnv({ ...ok, CORS_ORIGINS: 'https://a.example.com,*' }).success).toBe(false);
  });

  it('does not require CORS_ORIGINS outside production', () => {
    expect(parseEnv({ NODE_ENV: 'development', DATABASE_URL: 'postgres://x' }).success).toBe(true);
  });

  it('parses the new numeric and boolean settings', () => {
    expect(parseEnv({ ...ok, ENABLE_DOCS: 'true', DB_POOL_MAX: '25', RATE_LIMIT_MAX: '0' })).toMatchObject({
      success: true,
      data: { ENABLE_DOCS: true, DB_POOL_MAX: 25, RATE_LIMIT_MAX: 0 },
    });
    expect(parseEnv({ ...ok, DB_POOL_MAX: '0' }).success).toBe(false);
    expect(parseEnv({ ...ok, ENABLE_DOCS: 'yes' }).success).toBe(false);
  });

  it('parses origins and trust proxy values', () => {
    expect(parseOrigins('https://a.com/, https://b.com ,,')).toEqual(['https://a.com', 'https://b.com']);
    expect(parseOrigins(undefined)).toEqual([]);
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
  });
});

describe('CORS', () => {
  it('rejects unlisted origins in production mode', async () => {
    const res = await request(appWith()).get('/health/live').set('Origin', 'https://evil.example.com');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects an unlisted preflight', async () => {
    const res = await request(appWith()).options('/api/v1/products').set('Origin', 'https://evil.example.com').set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(403);
  });

  it('allows listed origins, with or without a trailing slash in the config', async () => {
    for (const origin of ['https://app.example.com', 'https://admin.example.com']) {
      const res = await request(appWith()).get('/health/live').set('Origin', origin);
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('allows requests without an Origin header (curl, health checks)', async () => {
    expect((await request(appWith()).get('/health/live')).status).toBe(200);
  });

  it('is open outside production when no origins are configured, and restricted when they are', async () => {
    const open = appWith({ NODE_ENV: 'development', CORS_ORIGINS: undefined });
    expect((await request(open).get('/health/live').set('Origin', 'http://localhost:5173')).status).toBe(200);
    const restricted = appWith({ NODE_ENV: 'development', CORS_ORIGINS: 'http://localhost:5173' });
    expect((await request(restricted).get('/health/live').set('Origin', 'http://other.test')).status).toBe(403);
  });
});

describe('docs exposure', () => {
  it('is disabled in production unless ENABLE_DOCS is true', async () => {
    const off = appWith();
    expect((await request(off).get('/docs.json')).status).toBe(404);
    expect((await request(off).get('/docs/')).status).toBe(404);
    const on = appWith({ ENABLE_DOCS: true });
    expect((await request(on).get('/docs.json')).status).toBe(200);
    expect((await request(on).get('/docs/')).status).toBe(200);
  });

  it('is enabled outside production', async () => {
    expect((await request(appWith({ NODE_ENV: 'development' })).get('/docs.json')).status).toBe(200);
  });
});

describe('hardening middleware', () => {
  it('sets security headers and hides x-powered-by', async () => {
    const res = await request(appWith()).get('/health/live');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('rate limits per client but never limits health checks', async () => {
    const app = appWith({ RATE_LIMIT_MAX: 2 });
    expect((await request(app).get('/api/v1/nothing')).status).toBe(404);
    expect((await request(app).get('/api/v1/nothing')).status).toBe(404);
    const limited = await request(app).get('/api/v1/nothing');
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } });
    for (let i = 0; i < 5; i++) expect((await request(app).get('/health/live')).status).toBe(200);
  });

  it('rejects bodies over 100kb with 413 and malformed JSON with 400', async () => {
    const app = appWith({ NODE_ENV: 'development' });
    const big = await request(app).post('/api/v1/categories').send({ name: 'x'.repeat(150_000) });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    const bad = await request(app).post('/api/v1/categories').set('Content-Type', 'application/json').send('{"name":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });

  it('compresses large responses', async () => {
    const res = await request(appWith({ ENABLE_DOCS: true })).get('/docs.json').set('Accept-Encoding', 'gzip');
    expect(res.headers['content-encoding']).toBe('gzip');
  });
});

describe('health', () => {
  it('/health/live answers without touching the database', async () => {
    const res = await request(appWith()).get('/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok' });
    expect(res.body.database).toBeUndefined();
  });
});

describe('log redaction', () => {
  function capture() {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    return { lines, logger: createLogger({ level: 'info', nodeEnv: 'production' }, stream) };
  }

  it('redacts authorization, cookies, and any password or token field', () => {
    const { lines, logger } = capture();
    logger.info(
      {
        req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1', accept: 'json' } },
        password: 'p1',
        token: 't1',
        user: { password: 'p2', token: 't2', name: 'kept' },
        body: { nested: { password: 'p3' } },
      },
      'request',
    );
    const out = lines.join('');
    for (const secret of ['Bearer abc', 'sid=1', 'p1', 't1', 'p2', 't2', 'p3']) expect(out).not.toContain(secret);
    const entry = JSON.parse(out) as { req: { headers: Record<string, string> }; user: { name: string } };
    expect(entry.req.headers.authorization).toBe('[REDACTED]');
    expect(entry.req.headers.accept).toBe('json');
    expect(entry.user.name).toBe('kept');
  });

  it('writes plain JSON in production (no pretty transport)', () => {
    const { lines, logger } = capture();
    logger.info('hello');
    expect(JSON.parse(lines.join('')).msg).toBe('hello');
  });
});
