import { Prisma } from '../../generated/prisma/client';
import type { PurchaseReturnStatus } from '../../generated/prisma/enums';
import { ReferenceType } from '../../shared/constants/references';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { inventoryService } from '../inventory/inventory.service';
import { outboxService } from '../outbox/outbox.service';
import { purchaseOrderRepository } from '../purchase-orders/purchase-orders.repository';
import { purchaseOrderService } from '../purchase-orders/purchase-orders.service';
import { purchaseReturnRepository, type LockedPurchaseReturn } from './purchase-returns.repository';
import type { CreatePurchaseReturnInput, ListPurchaseReturnsQuery } from './purchase-returns.schema';
import { assertTransition, invalidState, returnableQuantity } from './purchaseReturn.transitions';

async function lockOrFail(tx: Tx, id: string): Promise<LockedPurchaseReturn> {
  const found = await purchaseReturnRepository.lockForUpdate(tx, id);
  if (!found) throw new NotFoundError('Purchase return not found');
  return found;
}

async function moveTo(tx: Tx, current: LockedPurchaseReturn, target: PurchaseReturnStatus, data: Prisma.PurchaseReturnUncheckedUpdateManyInput) {
  assertTransition(current.status, target);
  if (!(await purchaseReturnRepository.compareAndSetStatus(tx, current.id, current.status, { status: target, ...data }))) {
    throw invalidState(current.status, target);
  }
}

export const purchaseReturnService = {
  /** DRAFT return of received goods. Quantities are capped by what was received minus what other live returns already claim. */
  async create(purchaseOrderId: string, input: CreatePurchaseReturnInput) {
    const id = await runInTransaction(async (tx) => {
      const po = await purchaseOrderRepository.lockForUpdate(tx, purchaseOrderId);
      if (!po) throw new NotFoundError('Purchase order not found');
      const poItems = new Map((await purchaseOrderRepository.findItems(tx, purchaseOrderId)).map((i) => [i.productId, i]));
      const claimed = await purchaseReturnRepository.activelyReturned(tx, purchaseOrderId);

      const lines = [...input.items]
        .sort((a, b) => a.productId.localeCompare(b.productId))
        .map((item) => {
          const poItem = poItems.get(item.productId);
          if (!poItem) throw new ValidationError('Product is not part of this purchase order', [{ location: 'body', field: 'items', message: `Not on the PO: ${item.productId}` }]);
          const available = returnableQuantity(poItem.quantityReceived, claimed.get(item.productId) ?? 0);
          if (item.quantity > available) {
            throw new ConflictError('Return exceeds the quantity received', { productId: item.productId, received: poItem.quantityReceived, returnable: available, requested: item.quantity }, 'OVER_RETURN');
          }
          return { productId: item.productId, quantity: item.quantity, unitCost: poItem.unitCost };
        });
      const credit = lines.reduce((sum, l) => sum.add(new Prisma.Decimal(l.unitCost).mul(l.quantity)), new Prisma.Decimal(0));

      return (
        await purchaseReturnRepository.create(tx, {
          returnNumber: await nextDocumentNumber(tx, 'PR'),
          purchaseOrderId,
          supplierId: po.supplierId,
          locationId: po.destinationLocationId,
          reason: input.reason,
          creditAmount: credit,
          items: { create: lines },
        })
      ).id;
    });
    return purchaseReturnService.getById(id);
  },

  /** DRAFT -> SHIPPED: the goods physically leave, so stock drops at the average cost. A shortage rolls everything back. */
  async ship(id: string) {
    await runInTransaction(async (tx) => {
      const current = await lockOrFail(tx, id);
      await moveTo(tx, current, 'SHIPPED', { shippedAt: new Date() });
      for (const item of await purchaseReturnRepository.findItems(tx, id)) {
        await inventoryService.applyMovement(tx, {
          productId: item.productId,
          locationId: current.locationId,
          type: 'PURCHASE_RETURN',
          quantity: item.quantity,
          referenceType: ReferenceType.PURCHASE_RETURN,
          referenceId: id,
          reason: `Return ${current.returnNumber}`,
        });
      }
      await outboxService.emit(tx, 'purchase_return.shipped', { id, returnNumber: current.returnNumber }, `purchase_return.shipped:${id}`);
    });
    return purchaseReturnService.getById(id);
  },

  /** SHIPPED -> CREDITED: the supplier acknowledged the return and issued credit. */
  async credit(id: string) {
    await runInTransaction(async (tx) => {
      const current = await lockOrFail(tx, id);
      await moveTo(tx, current, 'CREDITED', { creditedAt: new Date() });
    });
    return purchaseReturnService.getById(id);
  },

  async cancel(id: string) {
    await runInTransaction(async (tx) => {
      const current = await lockOrFail(tx, id);
      await moveTo(tx, current, 'CANCELLED', { cancelledAt: new Date() });
    });
    return purchaseReturnService.getById(id);
  },

  async getById(id: string) {
    const found = await purchaseReturnRepository.findById(id);
    if (!found) throw new NotFoundError('Purchase return not found');
    return found;
  },

  list(query: ListPurchaseReturnsQuery, purchaseOrderId?: string) {
    const where: Prisma.PurchaseReturnWhereInput = {
      ...(purchaseOrderId ? { purchaseOrderId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return purchaseReturnRepository.list(where, skip, take);
  },

  async listForOrder(purchaseOrderId: string, query: ListPurchaseReturnsQuery) {
    await purchaseOrderService.getById(purchaseOrderId);
    return purchaseReturnService.list(query, purchaseOrderId);
  },
};
