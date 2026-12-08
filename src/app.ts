import { randomUUID } from 'node:crypto';
import compression from 'compression';
import cors from 'cors';
import express, { type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { type Env, parseOrigins, parseTrustProxy } from './config/envSchema';
import { logger } from './config/logger';
import { buildOpenApiDocument } from './docs/openapi';
import { auditLog } from './middleware/auditLog';
import { idempotency } from './middleware/idempotency';
import { httpMetrics } from './middleware/metrics';
import { requestTimeout } from './middleware/requestTimeout';
import { errorHandler } from './middleware/errorHandler';
import { ForbiddenError } from './shared/errors/AppError';
import { notFound } from './middleware/notFound';
import { brandsRouter } from './modules/brands/brands.routes';
import { categoriesRouter } from './modules/categories/categories.routes';
import { inventoryRouter } from './modules/inventory/inventory.routes';
import { locationsRouter } from './modules/locations/locations.routes';
import { goodsReceiptsRouter, purchaseOrderReceiptsRouter } from './modules/goods-receipts/goods-receipts.routes';
import { purchaseOrdersRouter } from './modules/purchase-orders/purchase-orders.routes';
import { suppliersRouter } from './modules/suppliers/suppliers.routes';
import { transfersRouter } from './modules/transfers/transfers.routes';
import { customersRouter } from './modules/customers/customers.routes';
import { salesOrdersRouter } from './modules/sales-orders/sales-orders.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { productsRouter } from './modules/products/products.routes';
import { healthRouter } from './modules/health/health.routes';
import { auditLogsRouter } from './modules/audit-logs/audit-logs.routes';
import { purchaseOrderReturnsRouter, purchaseReturnsRouter } from './modules/purchase-returns/purchase-returns.routes';
import { salesOrderReturnsRouter, salesReturnsRouter } from './modules/sales-returns/sales-returns.routes';
import { stockCountsRouter } from './modules/stock-counts/stock-counts.routes';
import { metricsRouter } from './modules/metrics/metrics.routes';

export type AppConfig = Pick<
  Env,
  'NODE_ENV' | 'CORS_ORIGINS' | 'TRUST_PROXY' | 'RATE_LIMIT_MAX' | 'RATE_LIMIT_WINDOW_MS' | 'ENABLE_DOCS' | 'REQUEST_TIMEOUT_MS'
>;

/** Every router mounted under the app, in mount order. The docs test walks this list against the OpenAPI spec. */
export const apiMounts: { prefix: string; router: Router }[] = [
  { prefix: '/health', router: healthRouter },
  { prefix: '/metrics', router: metricsRouter },
  { prefix: '/api/v1/audit-logs', router: auditLogsRouter },
  { prefix: '/api/v1/categories', router: categoriesRouter },
  { prefix: '/api/v1/brands', router: brandsRouter },
  { prefix: '/api/v1/products', router: productsRouter },
  { prefix: '/api/v1/locations', router: locationsRouter },
  { prefix: '/api/v1/inventory', router: inventoryRouter },
  { prefix: '/api/v1/suppliers', router: suppliersRouter },
  { prefix: '/api/v1/purchase-orders/:id/receipts', router: purchaseOrderReceiptsRouter },
  { prefix: '/api/v1/purchase-orders/:id/returns', router: purchaseOrderReturnsRouter },
  { prefix: '/api/v1/purchase-returns', router: purchaseReturnsRouter },
  { prefix: '/api/v1/stock-counts', router: stockCountsRouter },
  { prefix: '/api/v1/purchase-orders', router: purchaseOrdersRouter },
  { prefix: '/api/v1/goods-receipts', router: goodsReceiptsRouter },
  { prefix: '/api/v1/transfers', router: transfersRouter },
  { prefix: '/api/v1/customers', router: customersRouter },
  { prefix: '/api/v1/sales-orders/:id/returns', router: salesOrderReturnsRouter },
  { prefix: '/api/v1/sales-returns', router: salesReturnsRouter },
  { prefix: '/api/v1/sales-orders', router: salesOrdersRouter },
  { prefix: '/api/v1/reports', router: reportsRouter },
];

export function buildApp(config: AppConfig) {
  const app = express();
  const isProduction = config.NODE_ENV === 'production';
  const origins = parseOrigins(config.CORS_ORIGINS);

  app.set('trust proxy', parseTrustProxy(config.TRUST_PROXY));

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const header = req.headers['x-request-id'];
        const id = typeof header === 'string' && header ? header : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
  // upgrade-insecure-requests breaks Swagger UI assets over plain http (local and behind a TLS-terminating proxy).
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'upgrade-insecure-requests': null } },
    }),
  );
  app.use(compression());
  app.use(
    cors({
      // Requests without an Origin header (curl, server to server, health checks) are not browser CORS requests.
      origin: (origin, callback) => {
        const openInDevelopment = origins.length === 0 && !isProduction;
        if (!origin || openInDevelopment || origins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new ForbiddenError('Origin not allowed by CORS'));
        }
      },
    }),
  );
  if (config.RATE_LIMIT_MAX > 0) {
    app.use(
      rateLimit({
        windowMs: config.RATE_LIMIT_WINDOW_MS,
        limit: config.RATE_LIMIT_MAX,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        skip: (req) => req.path.startsWith('/health') || req.path === '/metrics',
        handler: (_req, res) => {
          res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } });
        },
      }),
    );
  }
  app.use(httpMetrics);
  app.use(requestTimeout(config.REQUEST_TIMEOUT_MS ?? 30_000));
  app.use(express.json({ limit: '100kb' }));
  // Order matters: audit wraps res.json first, idempotency wraps it next, so a replay is never audited twice.
  app.use('/api/v1', auditLog, idempotency);

  if (!isProduction || config.ENABLE_DOCS) {
    const spec = buildOpenApiDocument();
    app.get('/docs.json', (_req, res) => {
      res.json(spec);
    });
    app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'Inventory API docs' }));
  }

  for (const { prefix, router } of apiMounts) app.use(prefix, router);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = buildApp(env);
