import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { salesOrderController } from './sales-orders.controller';
import {
  cancelSalesOrderSchema,
  createSalesOrderSchema,
  listSalesOrdersQuerySchema,
  paySalesOrderSchema,
} from './sales-orders.schema';

export const salesOrdersRouter = Router();

salesOrdersRouter.post(
  '/',
  validate({ body: createSalesOrderSchema }),
  asyncHandler((req, res) => salesOrderController.create(req, res)),
);
salesOrdersRouter.get(
  '/',
  validate({ query: listSalesOrdersQuerySchema }),
  asyncHandler((req, res) => salesOrderController.list(req, res)),
);
salesOrdersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => salesOrderController.getById(req, res)),
);
salesOrdersRouter.post(
  '/:id/confirm',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => salesOrderController.confirm(req, res)),
);
salesOrdersRouter.post(
  '/:id/payments',
  validate({ params: idParamSchema, body: paySalesOrderSchema }),
  asyncHandler((req, res) => salesOrderController.pay(req, res)),
);
salesOrdersRouter.post(
  '/:id/fulfil',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => salesOrderController.fulfil(req, res)),
);
salesOrdersRouter.post(
  '/:id/cancel',
  validate({ params: idParamSchema, body: cancelSalesOrderSchema }),
  asyncHandler((req, res) => salesOrderController.cancel(req, res)),
);
