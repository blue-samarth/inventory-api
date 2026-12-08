import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { inventoryController } from './inventory.controller';
import {
  adjustSchema,
  availabilityQuerySchema,
  historyQuerySchema,
  receiveSchema,
  reconciliationQuerySchema,
} from './inventory.schema';

export const inventoryRouter = Router();

inventoryRouter.post(
  '/receive',
  validate({ body: receiveSchema }),
  asyncHandler((req, res) => inventoryController.receive(req, res)),
);
inventoryRouter.post(
  '/adjust',
  validate({ body: adjustSchema }),
  asyncHandler((req, res) => inventoryController.adjust(req, res)),
);
inventoryRouter.get(
  '/availability',
  validate({ query: availabilityQuerySchema }),
  asyncHandler((req, res) => inventoryController.availability(req, res)),
);
inventoryRouter.get(
  '/reconciliation',
  validate({ query: reconciliationQuerySchema }),
  asyncHandler((req, res) => inventoryController.reconciliation(req, res)),
);
inventoryRouter.get(
  '/history',
  validate({ query: historyQuerySchema }),
  asyncHandler((req, res) => inventoryController.history(req, res)),
);
