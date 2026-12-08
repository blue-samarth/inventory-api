import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { idParamSchema } from '../../shared/schemas/common';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { customerController } from './customers.controller';
import { createCustomerSchema, listCustomersQuerySchema, updateCustomerSchema } from './customers.schema';

export const customersRouter = Router();

customersRouter.post(
  '/',
  validate({ body: createCustomerSchema }),
  asyncHandler((req, res) => customerController.create(req, res)),
);
customersRouter.get(
  '/',
  validate({ query: listCustomersQuerySchema }),
  asyncHandler((req, res) => customerController.list(req, res)),
);
customersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => customerController.getById(req, res)),
);
customersRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateCustomerSchema }),
  asyncHandler((req, res) => customerController.update(req, res)),
);
customersRouter.delete(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler((req, res) => customerController.remove(req, res)),
);
