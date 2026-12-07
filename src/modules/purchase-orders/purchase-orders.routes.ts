import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { purchaseOrderController } from './purchase-orders.controller';
import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  listPurchaseOrdersQuerySchema,
  updatePurchaseOrderSchema,
} from './purchase-orders.schema';

export const purchaseOrdersRouter = Router();

purchaseOrdersRouter.post(
  '/',
  validate({ body: createPurchaseOrderSchema }),
  asyncHandler((req, res) => purchaseOrderController.create(req, res)),
);
purchaseOrdersRouter.get(
  '/',
  validate({ query: listPurchaseOrdersQuerySchema }),
  asyncHandler((req, res) => purchaseOrderController.list(req, res)),
);
purchaseOrdersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => purchaseOrderController.getById(req, res)),
);
purchaseOrdersRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updatePurchaseOrderSchema }),
  asyncHandler((req, res) => purchaseOrderController.update(req, res)),
);
purchaseOrdersRouter.post(
  '/:id/submit',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => purchaseOrderController.submit(req, res)),
);
purchaseOrdersRouter.post(
  '/:id/cancel',
  validate({ params: idParamSchema, body: cancelPurchaseOrderSchema }),
  asyncHandler((req, res) => purchaseOrderController.cancel(req, res)),
);
purchaseOrdersRouter.post(
  '/:id/close',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => purchaseOrderController.close(req, res)),
);
