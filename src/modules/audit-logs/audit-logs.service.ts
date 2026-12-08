import type { Prisma } from '../../generated/prisma/client';
import { decodeCursor, toCursorPage } from '../../shared/utils/cursor';
import { auditLogRepository } from './audit-logs.repository';
import type { ListAuditLogsQuery } from './audit-logs.schema';

export const auditLogService = {
  async list(query: ListAuditLogsQuery) {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.resourceType ? { resourceType: query.resourceType } : {}),
      ...(query.resourceId ? { resourceId: query.resourceId } : {}),
      ...(query.actor ? { actor: query.actor } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
        : {}),
    };
    const rows = await auditLogRepository.list(where, query.cursor ? decodeCursor(query.cursor) : undefined, query.limit);
    const page = toCursorPage(rows, query.limit);
    return { ...page, items: page.items.map(({ seq: _seq, ...rest }) => rest) };
  },
};
