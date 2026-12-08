import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../../shared/utils/transaction';

const include = { items: { orderBy: { productId: 'asc' as const } } };

export const salesReturnRepository = {
  create(tx: Tx, data: Prisma.SalesReturnUncheckedCreateInput) {
    return tx.salesReturn.create({ data, include });
  },

  /** Units already returned per product for an order. */
  async returnedByProduct(tx: Tx, salesOrderId: string) {
    const rows = await tx.salesReturnItem.groupBy({
      by: ['productId'],
      where: { salesReturn: { salesOrderId } },
      _sum: { quantity: true, refundAmount: true },
    });
    return new Map(rows.map((r) => [r.productId, { quantity: r._sum.quantity ?? 0, refund: r._sum.refundAmount }]));
  },

  findById(id: string) {
    return prisma.salesReturn.findUnique({ where: { id }, include });
  },

  async listForOrder(salesOrderId: string, skip: number, take: number) {
    const where = { salesOrderId };
    const [items, total] = await prisma.$transaction([
      prisma.salesReturn.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, include }),
      prisma.salesReturn.count({ where }),
    ]);
    return { items, total };
  },
};
