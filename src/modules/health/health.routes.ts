import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { healthController } from './health.controller';

export const healthRouter = Router();

healthRouter.get('/', asyncHandler((req, res) => healthController.check(req, res)));
