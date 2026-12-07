import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { transferController } from './transfers.controller';
import {
  cancelTransferSchema,
  createTransferSchema,
  listTransfersQuerySchema,
  receiveTransferSchema,
  rejectTransferSchema,
} from './transfers.schema';

export const transfersRouter = Router();

transfersRouter.post(
  '/',
  validate({ body: createTransferSchema }),
  asyncHandler((req, res) => transferController.create(req, res)),
);
transfersRouter.get(
  '/',
  validate({ query: listTransfersQuerySchema }),
  asyncHandler((req, res) => transferController.list(req, res)),
);
transfersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => transferController.getById(req, res)),
);
transfersRouter.post(
  '/:id/approve',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => transferController.approve(req, res)),
);
transfersRouter.post(
  '/:id/reject',
  validate({ params: idParamSchema, body: rejectTransferSchema }),
  asyncHandler((req, res) => transferController.reject(req, res)),
);
transfersRouter.post(
  '/:id/cancel',
  validate({ params: idParamSchema, body: cancelTransferSchema }),
  asyncHandler((req, res) => transferController.cancel(req, res)),
);
transfersRouter.post(
  '/:id/dispatch',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => transferController.dispatch(req, res)),
);
transfersRouter.post(
  '/:id/receive',
  validate({ params: idParamSchema, body: receiveTransferSchema }),
  asyncHandler((req, res) => transferController.receive(req, res)),
);
