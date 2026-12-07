import { prisma } from '../../config/prisma';
import type { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../../shared/utils/transaction';

const itemsInclude = {
  items: { include: { product: { select: { sku: true, name: true } } }, orderBy: { product: { sku: 'asc' } } },
} satisfies Prisma.GoodsReceiptInclude;

export const goodsReceiptRepository = {
  create(tx: Tx, data: Prisma.GoodsReceiptUncheckedCreateInput) {
    return tx.goodsReceipt.create({ data });
  },

  findDetail(id: string) {
    return prisma.goodsReceipt.findUnique({
      where: { id },
      include: {
        ...itemsInclude,
        purchaseOrder: { select: { id: true, poNumber: true, status: true } },
        location: { select: { id: true, code: true, name: true } },
      },
    });
  },

  async listByPurchaseOrder(purchaseOrderId: string, skip: number, take: number) {
    const where: Prisma.GoodsReceiptWhereInput = { purchaseOrderId };
    const [items, total] = await prisma.$transaction([
      prisma.goodsReceipt.findMany({ where, skip, take, orderBy: { receivedAt: 'desc' }, include: itemsInclude }),
      prisma.goodsReceipt.count({ where }),
    ]);
    return { items, total };
  },
};
