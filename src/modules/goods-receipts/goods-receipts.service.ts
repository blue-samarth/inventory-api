import type { PurchaseOrderStatus } from '../../generated/prisma/enums';
import { ReferenceType } from '../../shared/constants/references';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction } from '../../shared/utils/transaction';
import { inventoryService } from '../inventory/inventory.service';
import { outboxService } from '../outbox/outbox.service';
import { purchaseOrderRepository } from '../purchase-orders/purchase-orders.repository';
import { assertTransition, canReceive, invalidState, nextStatusAfterReceipt } from '../purchase-orders/purchaseOrder.transitions';
import { goodsReceiptRepository } from './goods-receipts.repository';
import type { CreateReceiptInput, ListReceiptsQuery } from './goods-receipts.schema';

export const goodsReceiptService = {
  async create(purchaseOrderId: string, input: CreateReceiptInput) {
    const receiptId = await runInTransaction(async (tx) => {
      // 1. Serialize all receipts (and edits) on this PO.
      const po = await purchaseOrderRepository.lockForUpdate(tx, purchaseOrderId);
      if (!po) throw new NotFoundError('Purchase order not found');
      if (!canReceive(po.status)) throw invalidState(po.status);

      // 2. Items must belong to this PO.
      const poItems = new Map((await purchaseOrderRepository.findItems(tx, purchaseOrderId)).map((i) => [i.id, i]));
      const lines = input.items.map((line, index) => {
        const poItem = poItems.get(line.purchaseOrderItemId);
        if (!poItem) {
          throw new ValidationError('Item does not belong to this purchase order', [
            { location: 'body', field: `items.${index}.purchaseOrderItemId`, message: 'Not an item of this purchase order' },
          ]);
        }
        return { poItem, quantity: line.quantity };
      });
      // Deterministic order avoids lock-order deadlocks across concurrent receipts.
      lines.sort((a, b) => a.poItem.productId.localeCompare(b.poItem.productId));

      // 3. Atomic, conditional quantityReceived increments.
      for (const { poItem, quantity } of lines) {
        const updated = await purchaseOrderRepository.addReceivedQuantity(tx, poItem.id, purchaseOrderId, quantity);
        if (!updated) {
          const fresh = await purchaseOrderRepository.findItem(tx, poItem.id);
          throw new ConflictError(
            'Receipt exceeds the ordered quantity',
            { ordered: fresh?.quantityOrdered ?? poItem.quantityOrdered, alreadyReceived: fresh?.quantityReceived ?? 0, requested: quantity },
            'OVER_RECEIPT',
          );
        }
      }

      // 4. Receipt document (always at the PO destination).
      const receiptNumber = await nextDocumentNumber(tx, 'GR');
      const receipt = await goodsReceiptRepository.create(tx, {
        receiptNumber,
        purchaseOrderId,
        locationId: po.destinationLocationId,
        notes: input.notes ?? null,
        items: {
          create: lines.map(({ poItem, quantity }) => ({
            purchaseOrderItemId: poItem.id,
            productId: poItem.productId,
            quantityReceived: quantity,
          })),
        },
      });

      // 5. Stock movements, only through applyMovement.
      for (const { poItem, quantity } of lines) {
        await inventoryService.applyMovement(tx, {
          productId: poItem.productId,
          locationId: po.destinationLocationId,
          type: 'RECEIPT',
          quantity,
          unitCost: poItem.unitCost,
          referenceType: ReferenceType.GOODS_RECEIPT,
          referenceId: receipt.id,
          reason: `PO ${po.poNumber}`,
        });
      }

      await outboxService.emit(
        tx,
        'goods_receipt.created',
        { id: receipt.id, receiptNumber: receipt.receiptNumber, purchaseOrderId, locationId: po.destinationLocationId },
        `goods_receipt.created:${receipt.id}`,
      );

      // 6. Recompute PO status from the (locked) item rows.
      const items = await purchaseOrderRepository.findItems(tx, purchaseOrderId);
      const next: PurchaseOrderStatus = nextStatusAfterReceipt(items);
      if (next !== po.status) {
        assertTransition(po.status, next);
        const ok = await purchaseOrderRepository.compareAndSetStatus(tx, purchaseOrderId, po.status, { status: next });
        if (!ok) throw invalidState(po.status, next);
      }
      return receipt.id;
    });

    const receipt = await goodsReceiptService.getById(receiptId);
    return { receipt, purchaseOrder: receipt.purchaseOrder };
  },

  async getById(id: string) {
    const receipt = await goodsReceiptRepository.findDetail(id);
    if (!receipt) throw new NotFoundError('Goods receipt not found');
    return receipt;
  },

  async listForPurchaseOrder(purchaseOrderId: string, query: ListReceiptsQuery) {
    await purchaseOrderRepositoryExists(purchaseOrderId);
    const { skip, take } = toSkipTake(query);
    return goodsReceiptRepository.listByPurchaseOrder(purchaseOrderId, skip, take);
  },
};

async function purchaseOrderRepositoryExists(id: string): Promise<void> {
  const po = await purchaseOrderRepository.findDetail(id);
  if (!po) throw new NotFoundError('Purchase order not found');
}
