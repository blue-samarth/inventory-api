import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { goodsReceiptController } from './goods-receipts.controller';
import { createReceiptSchema, listReceiptsQuerySchema } from './goods-receipts.schema';

/** Mounted at /api/v1/purchase-orders/:id/receipts */
export const purchaseOrderReceiptsRouter = Router({ mergeParams: true });

purchaseOrderReceiptsRouter.post(
  '/',
  validate({ params: idParamSchema, body: createReceiptSchema }),
  asyncHandler((req, res) => goodsReceiptController.create(req, res)),
);
purchaseOrderReceiptsRouter.get(
  '/',
  validate({ params: idParamSchema, query: listReceiptsQuerySchema }),
  asyncHandler((req, res) => goodsReceiptController.listForPurchaseOrder(req, res)),
);

/** Mounted at /api/v1/goods-receipts. Receipts are append-only: no update or delete routes. */
export const goodsReceiptsRouter = Router();

goodsReceiptsRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => goodsReceiptController.getById(req, res)),
);
