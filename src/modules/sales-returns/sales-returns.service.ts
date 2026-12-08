import { Prisma } from '../../generated/prisma/client';
import { ReferenceType } from '../../shared/constants/references';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction } from '../../shared/utils/transaction';
import { generatePaymentReference } from '../sales-orders/salesOrder.payment';
import { inventoryService } from '../inventory/inventory.service';
import { outboxService } from '../outbox/outbox.service';
import { salesOrderRepository } from '../sales-orders/sales-orders.repository';
import { salesOrderService } from '../sales-orders/sales-orders.service';
import { invalidState } from '../sales-orders/salesOrder.transitions';
import { refundForLine } from './salesReturn.refund';
import { salesReturnRepository } from './sales-returns.repository';
import type { CreateSalesReturnInput, ListSalesReturnsQuery } from './sales-returns.schema';

export const salesReturnService = {
  /**
   * Returns units of a FULFILLED order. Serialized per order by the order row lock. Restocked units re-enter stock at the
   * current average cost; written-off units only produce a refund. Refunds are recorded as REFUNDED payments and move the
   * order to PARTIALLY_REFUNDED, then REFUNDED once the whole total has been given back.
   */
  async create(salesOrderId: string, input: CreateSalesReturnInput) {
    const id = await runInTransaction(async (tx) => {
      const order = await salesOrderRepository.lockForUpdate(tx, salesOrderId);
      if (!order) throw new NotFoundError('Sales order not found');
      if (order.status !== 'FULFILLED') throw invalidState(order.status);

      const detail = (await salesOrderRepository.findForReturn(tx, salesOrderId))!;
      const lines = new Map(detail.items.map((i) => [i.productId, i]));
      const returned = await salesReturnRepository.returnedByProduct(tx, salesOrderId);
      let remaining = new Prisma.Decimal(detail.totalAmount).sub(
        [...returned.values()].reduce((sum, r) => sum.add(r.refund ?? 0), new Prisma.Decimal(0)),
      );

      const priced = [...input.items]
        .sort((a, b) => a.productId.localeCompare(b.productId))
        .map((item) => {
          const line = lines.get(item.productId);
          if (!line) {
            throw new ValidationError('Product is not part of this order', [{ location: 'body', field: 'items', message: `Not on the order: ${item.productId}` }]);
          }
          const already = returned.get(item.productId)?.quantity ?? 0;
          if (already + item.quantity > line.quantity) {
            throw new ConflictError('Return exceeds the quantity sold', { productId: item.productId, sold: line.quantity, alreadyReturned: already, requested: item.quantity }, 'OVER_RETURN');
          }
          const refund = refundForLine(line, item.quantity, detail, remaining);
          remaining = remaining.sub(refund);
          return { ...item, refundAmount: refund };
        });
      const refundTotal = priced.reduce((sum, i) => sum.add(i.refundAmount), new Prisma.Decimal(0));

      const salesReturn = await salesReturnRepository.create(tx, {
        returnNumber: await nextDocumentNumber(tx, 'SR'),
        salesOrderId,
        locationId: order.locationId,
        refundAmount: refundTotal,
        notes: input.notes ?? null,
        items: { create: priced.map((i) => ({ productId: i.productId, quantity: i.quantity, restock: i.restock, refundAmount: i.refundAmount, reason: i.reason ?? null })) },
      });

      for (const item of priced) {
        if (!item.restock) continue;
        await inventoryService.applyMovement(tx, {
          productId: item.productId,
          locationId: order.locationId,
          type: 'SALE_RETURN',
          quantity: item.quantity,
          referenceType: ReferenceType.SALES_RETURN,
          referenceId: salesReturn.id,
          reason: `Return ${salesReturn.returnNumber} for ${order.orderNumber}`,
        });
      }

      if (refundTotal.greaterThan(0)) {
        const paid = await salesOrderRepository.latestSuccessfulPayment(tx, salesOrderId);
        const fullyRefunded = remaining.isZero();
        const next = fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        const moved =
          (await salesOrderRepository.compareAndSetPaymentStatus(tx, salesOrderId, 'PAID', next)) ||
          (await salesOrderRepository.compareAndSetPaymentStatus(tx, salesOrderId, 'PARTIALLY_REFUNDED', next));
        if (!moved) throw new ConflictError('Order payment state does not allow a refund', { paymentStatus: order.paymentStatus }, 'INVALID_STATE');
        await salesOrderRepository.createPayment(tx, {
          salesOrderId,
          amount: refundTotal,
          method: paid?.method ?? 'CASH',
          status: 'REFUNDED',
          reference: generatePaymentReference(),
        });
      }

      await outboxService.emit(
        tx,
        'sales_return.created',
        { id: salesReturn.id, returnNumber: salesReturn.returnNumber, salesOrderId, refundAmount: refundTotal.toFixed(2) },
        `sales_return.created:${salesReturn.id}`,
      );
      return salesReturn.id;
    });
    return salesReturnService.getById(id);
  },

  async getById(id: string) {
    const found = await salesReturnRepository.findById(id);
    if (!found) throw new NotFoundError('Sales return not found');
    return found;
  },

  async listForOrder(salesOrderId: string, query: ListSalesReturnsQuery) {
    await salesOrderService.getById(salesOrderId);
    const { skip, take } = toSkipTake(query);
    return salesReturnRepository.listForOrder(salesOrderId, skip, take);
  },
};

