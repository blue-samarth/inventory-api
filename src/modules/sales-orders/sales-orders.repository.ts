import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { PaymentStatus, SalesOrderStatus } from '../../generated/prisma/enums';
import type { Tx } from '../../shared/utils/transaction';

export interface LockedSalesOrder {
  id: string;
  orderNumber: string;
  status: SalesOrderStatus;
  paymentStatus: PaymentStatus;
  locationId: string;
  totalAmount: string;
}

export const salesOrderRepository = {
  /** Row lock that serializes every state-changing operation on one order. */
  async lockForUpdate(tx: Tx, id: string): Promise<LockedSalesOrder | null> {
    const rows = await tx.$queryRaw<LockedSalesOrder[]>(Prisma.sql`
      SELECT "id", "orderNumber", "status", "paymentStatus", "locationId", "totalAmount"::text AS "totalAmount"
      FROM "SalesOrder" WHERE "id" = ${id}::uuid FOR UPDATE`);
    return rows[0] ?? null;
  },

  create(tx: Tx, data: Prisma.SalesOrderUncheckedCreateInput) {
    return tx.salesOrder.create({ data, include: { items: { orderBy: { productId: 'asc' } } } });
  },

  /** Order totals and lines needed to price a return. */
  findForReturn(tx: Tx, id: string) {
    return tx.salesOrder.findUnique({
      where: { id },
      select: { subtotalAmount: true, totalAmount: true, items: { select: { productId: true, quantity: true, lineTotal: true } } },
    });
  },

  findItems(tx: Tx, salesOrderId: string) {
    return tx.salesOrderItem.findMany({ where: { salesOrderId }, orderBy: { productId: 'asc' } });
  },

  async compareAndSetStatus(
    tx: Tx,
    id: string,
    expected: SalesOrderStatus,
    data: Prisma.SalesOrderUncheckedUpdateManyInput,
  ): Promise<boolean> {
    const result = await tx.salesOrder.updateMany({ where: { id, status: expected }, data });
    return result.count === 1;
  },

  async compareAndSetPaymentStatus(
    tx: Tx,
    id: string,
    expected: PaymentStatus,
    next: PaymentStatus,
  ): Promise<boolean> {
    const result = await tx.salesOrder.updateMany({ where: { id, paymentStatus: expected }, data: { paymentStatus: next } });
    return result.count === 1;
  },

  createPayment(tx: Tx, data: Prisma.PaymentUncheckedCreateInput) {
    return tx.payment.create({ data });
  },

  latestSuccessfulPayment(tx: Tx, salesOrderId: string) {
    return tx.payment.findFirst({ where: { salesOrderId, status: 'SUCCESS' }, orderBy: { createdAt: 'desc' } });
  },

  findDetail(id: string) {
    return prisma.salesOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, email: true, phone: true } },
        location: { select: { id: true, code: true, name: true } },
        items: { include: { product: { select: { sku: true, name: true } } }, orderBy: { product: { sku: 'asc' } } },
        payments: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
  },

  async list(where: Prisma.SalesOrderWhereInput, skip: number, take: number) {
    const [items, total] = await prisma.$transaction([
      prisma.salesOrder.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { orderNumber: 'desc' }],
        include: {
          customer: { select: { id: true, name: true } },
          location: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.salesOrder.count({ where }),
    ]);
    return { items, total };
  },
};
