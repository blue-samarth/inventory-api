import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { salesReturnController } from './sales-returns.controller';
import { createSalesReturnSchema, listSalesReturnsQuerySchema } from './sales-returns.schema';

/** Mounted at /api/v1/sales-orders/:id/returns */
export const salesOrderReturnsRouter = Router({ mergeParams: true });
salesOrderReturnsRouter.post('/', validate({ params: idParamSchema, body: createSalesReturnSchema }), asyncHandler((req, res) => salesReturnController.create(req, res)));
salesOrderReturnsRouter.get('/', validate({ params: idParamSchema, query: listSalesReturnsQuerySchema }), asyncHandler((req, res) => salesReturnController.listForOrder(req, res)));

/** Mounted at /api/v1/sales-returns. Returns are append-only. */
export const salesReturnsRouter = Router();
salesReturnsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler((req, res) => salesReturnController.getById(req, res)));
