import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { healthController } from './health.controller';

export const healthRouter = Router();

healthRouter.get('/', asyncHandler((req, res) => healthController.check(req, res)));
/** Liveness: the process is up. Never touches the database. */
healthRouter.get('/live', (req, res) => healthController.live(req, res));
/** Readiness: the process can serve traffic, i.e. the database answers. */
healthRouter.get('/ready', asyncHandler((req, res) => healthController.check(req, res)));
