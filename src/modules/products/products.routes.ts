import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { productController } from './products.controller';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from './products.schema';

export const productsRouter = Router();

productsRouter.post(
  '/',
  validate({ body: createProductSchema }),
  asyncHandler((req, res) => productController.create(req, res)),
);
productsRouter.get(
  '/',
  validate({ query: listProductsQuerySchema }),
  asyncHandler((req, res) => productController.list(req, res)),
);
productsRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => productController.getById(req, res)),
);
productsRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateProductSchema }),
  asyncHandler((req, res) => productController.update(req, res)),
);
productsRouter.delete(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => productController.remove(req, res)),
);
