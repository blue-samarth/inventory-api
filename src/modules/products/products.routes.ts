import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { productController } from './products.controller';
import {
  barcodeSchema,
  convertQuerySchema,
  createProductSchema,
  createUomSchema,
  listProductsQuerySchema,
  uomParamSchema,
  updateProductSchema,
} from './products.schema';
import { z } from 'zod';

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
  '/barcode/:code',
  validate({ params: z.object({ code: barcodeSchema }) }),
  asyncHandler((req, res) => productController.getByBarcode(req, res)),
);
productsRouter.get(
  '/:id/uoms',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => productController.listUoms(req, res)),
);
productsRouter.post(
  '/:id/uoms',
  validate({ params: idParamSchema, body: createUomSchema }),
  asyncHandler((req, res) => productController.addUom(req, res)),
);
productsRouter.delete(
  '/:id/uoms/:unit',
  validate({ params: uomParamSchema }),
  asyncHandler((req, res) => productController.removeUom(req, res)),
);
productsRouter.get(
  '/:id/convert',
  validate({ params: idParamSchema, query: convertQuerySchema }),
  asyncHandler((req, res) => productController.convert(req, res)),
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
