import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { brandController } from './brands.controller';
import { createBrandSchema, listBrandsQuerySchema, updateBrandSchema } from './brands.schema';

export const brandsRouter = Router();

brandsRouter.post(
  '/',
  validate({ body: createBrandSchema }),
  asyncHandler((req, res) => brandController.create(req, res)),
);
brandsRouter.get(
  '/',
  validate({ query: listBrandsQuerySchema }),
  asyncHandler((req, res) => brandController.list(req, res)),
);
brandsRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => brandController.getById(req, res)),
);
brandsRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateBrandSchema }),
  asyncHandler((req, res) => brandController.update(req, res)),
);
brandsRouter.delete(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => brandController.remove(req, res)),
);
