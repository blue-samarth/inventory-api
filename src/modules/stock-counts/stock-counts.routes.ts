import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { stockCountController } from './stock-counts.controller';
import { createStockCountSchema, listStockCountsQuerySchema, recordCountsSchema } from './stock-counts.schema';

export const stockCountsRouter = Router();

stockCountsRouter.post('/', validate({ body: createStockCountSchema }), asyncHandler((req, res) => stockCountController.create(req, res)));
stockCountsRouter.get('/', validate({ query: listStockCountsQuerySchema }), asyncHandler((req, res) => stockCountController.list(req, res)));
stockCountsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler((req, res) => stockCountController.getById(req, res)));
stockCountsRouter.post('/:id/counts', validate({ params: idParamSchema, body: recordCountsSchema }), asyncHandler((req, res) => stockCountController.record(req, res)));
stockCountsRouter.post('/:id/post', validate({ params: idParamSchema }), asyncHandler((req, res) => stockCountController.post(req, res)));
stockCountsRouter.post('/:id/cancel', validate({ params: idParamSchema }), asyncHandler((req, res) => stockCountController.cancel(req, res)));
