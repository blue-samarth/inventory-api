import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { reportsController } from './reports.controller';
import {
  inTransitQuerySchema,
  inventorySummaryQuerySchema,
  lowStockQuerySchema,
  productMovementQuerySchema,
  purchasesQuerySchema,
  salesSummaryQuerySchema,
  stockValuationQuerySchema,
} from './reports.schema';

export const reportsRouter = Router();

reportsRouter.get(
  '/inventory-summary',
  validate({ query: inventorySummaryQuerySchema }),
  asyncHandler((req, res) => reportsController.inventorySummary(req, res)),
);
reportsRouter.get(
  '/low-stock',
  validate({ query: lowStockQuerySchema }),
  asyncHandler((req, res) => reportsController.lowStock(req, res)),
);
reportsRouter.get(
  '/in-transit',
  validate({ query: inTransitQuerySchema }),
  asyncHandler((req, res) => reportsController.inTransit(req, res)),
);
reportsRouter.get(
  '/stock-valuation',
  validate({ query: stockValuationQuerySchema }),
  asyncHandler((req, res) => reportsController.stockValuation(req, res)),
);
reportsRouter.get(
  '/sales-summary',
  validate({ query: salesSummaryQuerySchema }),
  asyncHandler((req, res) => reportsController.salesSummary(req, res)),
);
reportsRouter.get(
  '/product-movement',
  validate({ query: productMovementQuerySchema }),
  asyncHandler((req, res) => reportsController.productMovement(req, res)),
);
reportsRouter.get(
  '/purchases',
  validate({ query: purchasesQuerySchema }),
  asyncHandler((req, res) => reportsController.purchases(req, res)),
);
