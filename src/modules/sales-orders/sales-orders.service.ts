import { env } from '../../config/env';
import type { Prisma } from '../../generated/prisma/client';
import type { SalesOrderStatus } from '../../generated/prisma/enums';
import { ReferenceType } from '../../shared/constants/references';
import { AppError, ConflictError, InsufficientStockError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { customerRepository } from '../customers/customers.repository';
import { inventoryService } from '../inventory/inventory.service';
import { outboxService } from '../outbox/outbox.service';
import { locationRepository } from '../locations/locations.repository';
import { productRepository } from '../products/products.repository';
import { salesOrderRepository, type LockedSalesOrder } from './sales-orders.repository';
import type {
  CancelSalesOrderInput,
  CreateSalesOrderInput,
  ListSalesOrdersQuery,
  PaySalesOrderInput,
} from './sales-orders.schema';
import { generatePaymentReference, resolvePaymentOutcome } from './salesOrder.payment';
import { computeOrderTotals } from './salesOrder.totals';
import { assertTransition, invalidState } from './salesOrder.transitions';

function badRef(field: string, message: string): ValidationError {
  return new ValidationError(message, [{ location: 'body', field, message }]);
}

async function lockOrFail(tx: Tx, id: string): Promise<LockedSalesOrder> {
  const order = await salesOrderRepository.lockForUpdate(tx, id);
  if (!order) throw new NotFoundError('Sales order not found');
  return order;
}

async function moveTo(
  tx: Tx,
  order: LockedSalesOrder,
  target: SalesOrderStatus,
  data: Prisma.SalesOrderUncheckedUpdateManyInput = {},
): Promise<void> {
  assertTransition(order.status, target);
  const ok = await salesOrderRepository.compareAndSetStatus(tx, order.id, order.status, { status: target, ...data });
  if (!ok) throw invalidState(order.status, target);
}

const movementBase = (order: { id: string; locationId: string }) => ({
  locationId: order.locationId,
  referenceType: ReferenceType.SALES_ORDER,
  referenceId: order.id,
});

export const salesOrderService = {
  async create(input: CreateSalesOrderInput) {
    const location = await locationRepository.findById(input.locationId);
    if (!location) throw badRef('locationId', 'Location does not exist');
    if (!location.isActive) throw badRef('locationId', 'Location is inactive');
    if (input.customerId) {
      const customer = await customerRepository.findById(input.customerId);
      if (!customer) throw badRef('customerId', 'Customer does not exist');
      if (!customer.isActive) throw badRef('customerId', 'Customer is inactive');
    }
    const products = new Map((await productRepository.findByIds(input.items.map((i) => i.productId))).map((p) => [p.id, p]));
    input.items.forEach((item, index) => {
      const product = products.get(item.productId);
      if (!product) throw badRef(`items.${index}.productId`, 'Product does not exist');
      if (!product.isActive) throw badRef(`items.${index}.productId`, 'Product is inactive');
    });

    // unitPrice is a snapshot of the product price at order time.
    const priced = input.items
      .map((item) => ({ productId: item.productId, quantity: item.quantity, unitPrice: products.get(item.productId)!.unitPrice }))
      .sort((a, b) => a.productId.localeCompare(b.productId));
    let totals: ReturnType<typeof computeOrderTotals>;
    try {
      totals = computeOrderTotals(priced, input.discountAmount ?? 0, input.taxRate ?? 0);
    } catch (err) {
      if (err instanceof RangeError) throw badRef('discountAmount', err.message);
      throw err;
    }
    const { rows, total } = totals;

    const id = await runInTransaction(async (tx) => {
      const orderNumber = await nextDocumentNumber(tx, 'SO');
      const order = await salesOrderRepository.create(tx, {
        orderNumber,
        customerId: input.customerId ?? null,
        locationId: input.locationId,
        notes: input.notes ?? null,
        subtotalAmount: totals.subtotal,
        discountAmount: totals.discount,
        taxRate: totals.taxRate,
        taxAmount: totals.tax,
        totalAmount: total,
        items: {
          create: priced.map((line, i) => ({
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: rows[i]!.unitPrice,
            lineTotal: rows[i]!.lineTotal,
          })),
        },
      });

      // Reserve every line; collect all shortages instead of stopping at the first one.
      const shortLines: { productId: string; requested: number; available: number }[] = [];
      for (const line of priced) {
        try {
          await inventoryService.applyMovement(tx, {
            ...movementBase(order),
            productId: line.productId,
            type: 'RESERVE',
            quantity: line.quantity,
            reason: `Order ${orderNumber}`,
          });
        } catch (err) {
          if (!(err instanceof InsufficientStockError)) throw err;
          const details = err.details as { requested: number; available: number };
          shortLines.push({ productId: line.productId, requested: details.requested, available: details.available });
        }
      }
      if (shortLines.length > 0) {
        throw new ConflictError('Insufficient stock for one or more items', { lines: shortLines }, 'INSUFFICIENT_STOCK');
      }
      return order.id;
    });
    return salesOrderService.getById(id);
  },

  async getById(id: string) {
    const order = await salesOrderRepository.findDetail(id);
    if (!order) throw new NotFoundError('Sales order not found');
    const { items, ...header } = order;
    return {
      ...header,
      items: items.map((i) => ({
        id: i.id,
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal,
      })),
    };
  },

  list(query: ListSalesOrdersQuery) {
    const where: Prisma.SalesOrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.locationId ? { locationId: query.locationId } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
        : {}),
      ...(query.search ? { orderNumber: { contains: query.search, mode: 'insensitive' } } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return salesOrderRepository.list(where, skip, take);
  },

  async confirm(id: string) {
    await runInTransaction(async (tx) => {
      const order = await lockOrFail(tx, id);
      await moveTo(tx, order, 'CONFIRMED', { confirmedAt: new Date() });
    });
    return salesOrderService.getById(id);
  },

  async pay(id: string, input: PaySalesOrderInput) {
    const paymentId = await runInTransaction(async (tx) => {
      const order = await lockOrFail(tx, id);
      if (order.status !== 'PENDING' && order.status !== 'CONFIRMED') throw invalidState(order.status);
      if (order.paymentStatus !== 'UNPAID' && order.paymentStatus !== 'FAILED') {
        throw new ConflictError('Order is not payable', { paymentStatus: order.paymentStatus }, 'INVALID_STATE');
      }
      const outcome = resolvePaymentOutcome(input.simulateFailure, env.NODE_ENV);
      const claimed = await salesOrderRepository.compareAndSetPaymentStatus(
        tx,
        id,
        order.paymentStatus,
        outcome === 'SUCCESS' ? 'PAID' : 'FAILED',
      );
      if (!claimed) throw new ConflictError('Order is not payable', undefined, 'INVALID_STATE');
      const payment = await salesOrderRepository.createPayment(tx, {
        salesOrderId: id,
        amount: order.totalAmount, // always the order total
        method: input.method,
        status: outcome,
        reference: generatePaymentReference(),
      });
      return payment.id;
    });
    const salesOrder = await salesOrderService.getById(id);
    return { payment: salesOrder.payments.find((p) => p.id === paymentId), salesOrder };
  },

  async fulfil(id: string) {
    await runInTransaction(async (tx) => {
      const order = await lockOrFail(tx, id);
      assertTransition(order.status, 'FULFILLED');
      if (order.paymentStatus !== 'PAID') {
        throw new ConflictError('Order must be paid before fulfilment', { paymentStatus: order.paymentStatus }, 'PAYMENT_REQUIRED');
      }
      await moveTo(tx, order, 'FULFILLED', { fulfilledAt: new Date() });
      for (const item of await salesOrderRepository.findItems(tx, id)) {
        await inventoryService.applyMovement(tx, {
          ...movementBase(order),
          productId: item.productId,
          type: 'SALE',
          quantity: item.quantity,
          consumeReserved: true,
          reason: `Order ${order.orderNumber}`,
        });
      }
      await outboxService.emit(tx, 'sales_order.fulfilled', { id, orderNumber: order.orderNumber, locationId: order.locationId, total: order.totalAmount }, `sales_order.fulfilled:${id}`);
    });
    return salesOrderService.getById(id);
  },

  async cancel(id: string, input: CancelSalesOrderInput) {
    await runInTransaction(async (tx) => {
      const order = await lockOrFail(tx, id);
      await moveTo(tx, order, 'CANCELLED', { cancelledAt: new Date(), cancelReason: input.reason ?? null });
      for (const item of await salesOrderRepository.findItems(tx, id)) {
        await inventoryService.applyMovement(tx, {
          ...movementBase(order),
          productId: item.productId,
          type: 'RELEASE',
          quantity: item.quantity,
          reason: `Order ${order.orderNumber} cancelled`,
        });
      }
      if (order.paymentStatus === 'PAID') {
        const paid = await salesOrderRepository.latestSuccessfulPayment(tx, id);
        const refunded = await salesOrderRepository.compareAndSetPaymentStatus(tx, id, 'PAID', 'REFUNDED');
        if (!refunded) throw new AppError(500, 'INTERNAL_ERROR', 'Payment state changed during cancellation');
        await salesOrderRepository.createPayment(tx, {
          salesOrderId: id,
          amount: order.totalAmount,
          method: paid?.method ?? 'CASH',
          status: 'REFUNDED',
          reference: generatePaymentReference(),
        });
      }
    });
    return salesOrderService.getById(id);
  },
};
