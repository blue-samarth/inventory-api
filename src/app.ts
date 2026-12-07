import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { pinoHttp } from 'pino-http';
import { logger } from './config/logger';
import { errorHandler } from './middleware/errorHandler';
import { notFound } from './middleware/notFound';
import { brandsRouter } from './modules/brands/brands.routes';
import { categoriesRouter } from './modules/categories/categories.routes';
import { inventoryRouter } from './modules/inventory/inventory.routes';
import { locationsRouter } from './modules/locations/locations.routes';
import { productsRouter } from './modules/products/products.routes';
import { healthRouter } from './modules/health/health.routes';

export const app = express();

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
app.use(cors());
app.use(express.json());

app.use('/health', healthRouter);
app.use('/api/v1/categories', categoriesRouter);
app.use('/api/v1/brands', brandsRouter);
app.use('/api/v1/products', productsRouter);
app.use('/api/v1/locations', locationsRouter);
app.use('/api/v1/inventory', inventoryRouter);

app.use(notFound);
app.use(errorHandler);
