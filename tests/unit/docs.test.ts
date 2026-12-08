import SwaggerParser from '@apidevtools/swagger-parser';
import type { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { apiMounts, buildApp } from '../../src/app';
import { buildOpenApiDocument, endpoints } from '../../src/docs/openapi';

const app = buildApp({
  NODE_ENV: 'development',
  CORS_ORIGINS: undefined,
  TRUST_PROXY: undefined,
  RATE_LIMIT_MAX: 0,
  RATE_LIMIT_WINDOW_MS: 60_000,
  ENABLE_DOCS: false,
  REQUEST_TIMEOUT_MS: 30_000,
});

const toDocPath = (p: string) => p.replace(/:(\w+)/g, '{$1}').replace(/(.)\/$/, '$1');

/** Every "METHOD /path" actually registered on a router. */
function routesOf(prefix: string, router: Router): string[] {
  const out: string[] = [];
  for (const layer of router.stack as { route?: { path: string; methods: Record<string, boolean> } }[]) {
    if (!layer.route) continue;
    const full = toDocPath(prefix + (layer.route.path === '/' ? '' : layer.route.path));
    for (const method of Object.keys(layer.route.methods)) out.push(`${method.toUpperCase()} ${full}`);
  }
  return out;
}

describe('OpenAPI document', () => {
  it('is served at /docs.json and is a valid OpenAPI 3.x document', async () => {
    const res = await request(app).get('/docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBeTruthy();
    await expect(SwaggerParser.validate(structuredClone(res.body))).resolves.toBeDefined();
  });

  it('serves Swagger UI at /docs', async () => {
    const res = await request(app).get('/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });

  it('documents every mounted route, and nothing that is not mounted', () => {
    const mounted = apiMounts.flatMap(({ prefix, router }) => routesOf(prefix, router)).sort();
    expect(mounted.length).toBeGreaterThan(40);
    const spec = buildOpenApiDocument() as { paths: Record<string, Record<string, unknown>> };
    const documented = Object.entries(spec.paths)
      .flatMap(([path, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${path}`))
      .sort();
    expect(documented).toEqual(mounted);
    expect(endpoints).toHaveLength(mounted.length);
  });

  it('generates request schemas from the Zod schemas, with standard error responses', () => {
    const spec = buildOpenApiDocument() as { paths: Record<string, Record<string, any>>; };
    const create = spec.paths['/api/v1/products']!['post'];
    expect(create.requestBody.content['application/json'].schema.required).toEqual(
      expect.arrayContaining(['sku', 'name', 'categoryId', 'brandId', 'unitPrice', 'costPrice']),
    );
    expect(Object.keys(create.responses)).toEqual(expect.arrayContaining(['201', '400', '409', '500']));
    const getOne = spec.paths['/api/v1/products/{id}']!['get'];
    expect(Object.keys(getOne.responses)).toEqual(expect.arrayContaining(['200', '400', '404']));
    expect(getOne.parameters[0]).toMatchObject({ name: 'id', in: 'path', required: true });
    const list = spec.paths['/api/v1/products']!['get'];
    expect(list.parameters.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['page', 'limit', 'search']));
    expect(list.responses['200'].content['application/json'].schema.properties.meta).toBeDefined();
  });

  it('carries examples on the main write endpoints', () => {
    const spec = buildOpenApiDocument() as { paths: Record<string, Record<string, any>> };
    const examples = [
      ['/api/v1/inventory/receive', 'post'],
      ['/api/v1/inventory/adjust', 'post'],
      ['/api/v1/purchase-orders', 'post'],
      ['/api/v1/purchase-orders/{id}/receipts', 'post'],
      ['/api/v1/transfers/{id}/receive', 'post'],
      ['/api/v1/sales-orders', 'post'],
    ] as const;
    for (const [path, method] of examples) {
      expect(spec.paths[path]![method].requestBody.content['application/json'].example, path).toBeDefined();
    }
  });

  it('keeps every example valid against its own Zod schema', () => {
    for (const e of endpoints) {
      if (e.example === undefined || !e.body) continue;
      expect(e.body.safeParse(e.example).success, `${e.method} ${e.path}`).toBe(true);
    }
  });
});

describe('generated endpoint reference', () => {
  it('docs/api-endpoints.md is up to date (run `npm run docs:api`)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { renderEndpointTable } = await import('../../src/docs/endpointTable');
    expect(readFileSync(join(__dirname, '..', '..', 'docs', 'api-endpoints.md'), 'utf8')).toBe(renderEndpointTable());
  });
});
