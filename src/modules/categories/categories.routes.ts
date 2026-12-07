import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { categoryController } from './categories.controller';
import { createCategorySchema, listCategoriesQuerySchema, updateCategorySchema } from './categories.schema';

export const categoriesRouter = Router();

categoriesRouter.post(
  '/',
  validate({ body: createCategorySchema }),
  asyncHandler((req, res) => categoryController.create(req, res)),
);
categoriesRouter.get(
  '/',
  validate({ query: listCategoriesQuerySchema }),
  asyncHandler((req, res) => categoryController.list(req, res)),
);
categoriesRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => categoryController.getById(req, res)),
);
categoriesRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateCategorySchema }),
  asyncHandler((req, res) => categoryController.update(req, res)),
);
categoriesRouter.delete(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => categoryController.remove(req, res)),
);
