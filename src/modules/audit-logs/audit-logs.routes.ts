import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { cursorBody } from '../../shared/utils/cursor';
import { listAuditLogsQuerySchema, type ListAuditLogsQuery } from './audit-logs.schema';
import { auditLogService } from './audit-logs.service';

export const auditLogsRouter = Router();

auditLogsRouter.get(
  '/',
  validate({ query: listAuditLogsQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = req.query as unknown as ListAuditLogsQuery;
    res.json(cursorBody(await auditLogService.list(query), query.limit));
  }),
);
