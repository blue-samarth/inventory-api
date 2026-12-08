import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { purchaseReturnController } from './purchase-returns.controller';
import { createPurchaseReturnSchema, listPurchaseReturnsQuerySchema } from './purchase-returns.schema';

/** Mounted at /api/v1/purchase-orders/:id/returns */
export const purchaseOrderReturnsRouter = Router({ mergeParams: true });
purchaseOrderReturnsRouter.post('/', validate({ params: idParamSchema, body: createPurchaseReturnSchema }), asyncHandler((req, res) => purchaseReturnController.create(req, res)));
purchaseOrderReturnsRouter.get('/', validate({ params: idParamSchema, query: listPurchaseReturnsQuerySchema }), asyncHandler((req, res) => purchaseReturnController.listForOrder(req, res)));

/** Mounted at /api/v1/purchase-returns */
export const purchaseReturnsRouter = Router();
purchaseReturnsRouter.get('/', validate({ query: listPurchaseReturnsQuerySchema }), asyncHandler((req, res) => purchaseReturnController.list(req, res)));
purchaseReturnsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler((req, res) => purchaseReturnController.getById(req, res)));
purchaseReturnsRouter.post('/:id/ship', validate({ params: idParamSchema }), asyncHandler((req, res) => purchaseReturnController.ship(req, res)));
purchaseReturnsRouter.post('/:id/credit', validate({ params: idParamSchema }), asyncHandler((req, res) => purchaseReturnController.credit(req, res)));
purchaseReturnsRouter.post('/:id/cancel', validate({ params: idParamSchema }), asyncHandler((req, res) => purchaseReturnController.cancel(req, res)));
