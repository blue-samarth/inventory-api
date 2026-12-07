import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { locationController } from './locations.controller';
import {
  createLocationSchema,
  listLocationInventoryQuerySchema,
  listLocationsQuerySchema,
  updateLocationSchema,
} from './locations.schema';

export const locationsRouter = Router();


locationsRouter.post(
  '/',
  validate({ body: createLocationSchema }),
  asyncHandler((req, res) => locationController.create(req, res)),
);
locationsRouter.get(
  '/',
  validate({ query: listLocationsQuerySchema }),
  asyncHandler((req, res) => locationController.list(req, res)),
);
locationsRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => locationController.getById(req, res)),
);
locationsRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateLocationSchema }),
  asyncHandler((req, res) => locationController.update(req, res)),
);
locationsRouter.patch(
  '/:id/activate',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => locationController.setActive(req, res, true)),
);
locationsRouter.patch(
  '/:id/deactivate',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => locationController.setActive(req, res, false)),
);
locationsRouter.get(
  '/:id/inventory',
  validate({ params: idParamSchema, query: listLocationInventoryQuerySchema }),
  asyncHandler((req, res) => locationController.inventory(req, res)),
);
