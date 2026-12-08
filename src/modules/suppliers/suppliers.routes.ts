import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { supplierController } from './suppliers.controller';
import { createSupplierSchema, listSuppliersQuerySchema, updateSupplierSchema } from './suppliers.schema';

export const suppliersRouter = Router();

suppliersRouter.post(
  '/',
  validate({ body: createSupplierSchema }),
  asyncHandler((req, res) => supplierController.create(req, res)),
);
suppliersRouter.get(
  '/',
  validate({ query: listSuppliersQuerySchema }),
  asyncHandler((req, res) => supplierController.list(req, res)),
);
suppliersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => supplierController.getById(req, res)),
);
suppliersRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateSupplierSchema }),
  asyncHandler((req, res) => supplierController.update(req, res)),
);
suppliersRouter.delete(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => supplierController.remove(req, res)),
);
