import type { Prisma } from '../../generated/prisma/client';
import type { StockTransferStatus } from '../../generated/prisma/enums';
import { ReferenceType } from '../../shared/constants/references';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { outboxService } from '../outbox/outbox.service';
import { inventoryService } from '../inventory/inventory.service';
import { locationRepository } from '../locations/locations.repository';
import { productRepository } from '../products/products.repository';
import { transferRepository, type LockedTransfer } from './transfers.repository';
import type {
  CancelTransferInput,
  CreateTransferInput,
  ListTransfersQuery,
  ReceiveTransferInput,
  RejectTransferInput,
} from './transfers.schema';
import { assertTransition, canReceive, invalidState, nextStatusAfterReceive } from './stockTransfer.transitions';

function badRef(field: string, message: string): ValidationError {
  return new ValidationError(message, [{ location: 'body', field, message }]);
}

async function assertLocationUsable(id: string, field: string): Promise<void> {
  const location = await locationRepository.findById(id);
  if (!location) throw badRef(field, 'Location does not exist');
  if (!location.isActive) throw badRef(field, 'Location is inactive');
}

async function lockOrFail(tx: Tx, id: string): Promise<LockedTransfer> {
  const transfer = await transferRepository.lockForUpdate(tx, id);
  if (!transfer) throw new NotFoundError('Transfer not found');
  return transfer;
}

/** Validates the transition, then compare-and-sets the status. Call after locking. */
async function moveTo(
  tx: Tx,
  transfer: LockedTransfer,
  target: StockTransferStatus,
  data: Prisma.StockTransferUncheckedUpdateManyInput = {},
): Promise<void> {
  assertTransition(transfer.status, target);
  const ok = await transferRepository.compareAndSetStatus(tx, transfer.id, transfer.status, { status: target, ...data });
  if (!ok) throw invalidState(transfer.status, target);
}

const reasonFor = (transfer: LockedTransfer): string => `Transfer ${transfer.transferNumber}`;

export const transferService = {
  async create(input: CreateTransferInput) {
    await assertLocationUsable(input.sourceLocationId, 'sourceLocationId');
    await assertLocationUsable(input.destinationLocationId, 'destinationLocationId');
    const products = new Map((await productRepository.findByIds(input.items.map((i) => i.productId))).map((p) => [p.id, p]));
    input.items.forEach((item, index) => {
      const product = products.get(item.productId);
      if (!product) throw badRef(`items.${index}.productId`, 'Product does not exist');
      if (!product.isActive) throw badRef(`items.${index}.productId`, 'Product is inactive');
    });

    const id = await runInTransaction(async (tx) => {
      const transferNumber = await nextDocumentNumber(tx, 'TR');
      const created = await transferRepository.create(tx, {
        transferNumber,
        sourceLocationId: input.sourceLocationId,
        destinationLocationId: input.destinationLocationId,
        notes: input.notes ?? null,
        items: { create: input.items.map((i) => ({ productId: i.productId, quantityRequested: i.quantity })) },
      });
      return created.id;
    });
    return transferService.getById(id);
  },

  async getById(id: string) {
    const transfer = await transferRepository.findDetail(id);
    if (!transfer) throw new NotFoundError('Transfer not found');
    const { items, ...header } = transfer;
    return {
      ...header,
      items: items.map((i) => ({
        id: i.id,
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        quantityRequested: i.quantityRequested,
        quantityDispatched: i.quantityDispatched,
        quantityReceived: i.quantityReceived,
        quantityDamaged: i.quantityDamaged,
        quantityMissing: i.quantityMissing,
        unaccounted: i.quantityDispatched - i.quantityReceived - i.quantityDamaged - i.quantityMissing,
      })),
    };
  },

  list(query: ListTransfersQuery) {
    const where: Prisma.StockTransferWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.sourceLocationId ? { sourceLocationId: query.sourceLocationId } : {}),
      ...(query.destinationLocationId ? { destinationLocationId: query.destinationLocationId } : {}),
      ...(query.productId ? { items: { some: { productId: query.productId } } } : {}),
      ...(query.from || query.to
        ? { requestedAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
        : {}),
    };
    const { skip, take } = toSkipTake(query);
    return transferRepository.list(where, skip, take);
  },

  /** DRAFT -> APPROVED, reserving every line at the source. Any shortage rolls the whole approval back. */
  async approve(id: string) {
    await runInTransaction(async (tx) => {
      const transfer = await lockOrFail(tx, id);
      await moveTo(tx, transfer, 'APPROVED', { approvedAt: new Date() });
      for (const item of await transferRepository.findItems(tx, id)) {
        await inventoryService.applyMovement(tx, {
          productId: item.productId,
          locationId: transfer.sourceLocationId,
          type: 'RESERVE',
          quantity: item.quantityRequested,
          referenceType: ReferenceType.STOCK_TRANSFER,
          referenceId: id,
          reason: reasonFor(transfer),
        });
      }
    });
    return transferService.getById(id);
  },

  async reject(id: string, input: RejectTransferInput) {
    await runInTransaction(async (tx) => {
      const transfer = await lockOrFail(tx, id);
      await moveTo(tx, transfer, 'REJECTED', { rejectionReason: input.reason });
    });
    return transferService.getById(id);
  },

  /** DRAFT or APPROVED -> CANCELLED. Cancelling an approved transfer releases its reservations. */
  async cancel(id: string, input: CancelTransferInput) {
    await runInTransaction(async (tx) => {
      const transfer = await lockOrFail(tx, id);
      const wasApproved = transfer.status === 'APPROVED';
      await moveTo(tx, transfer, 'CANCELLED', { cancelledAt: new Date(), cancelReason: input.reason ?? null });
      if (!wasApproved) return;
      for (const item of await transferRepository.findItems(tx, id)) {
        await inventoryService.applyMovement(tx, {
          productId: item.productId,
          locationId: transfer.sourceLocationId,
          type: 'RELEASE',
          quantity: item.quantityRequested,
          referenceType: ReferenceType.STOCK_TRANSFER,
          referenceId: id,
          reason: `${reasonFor(transfer)} cancelled`,
        });
      }
    });
    return transferService.getById(id);
  },

  /** APPROVED -> DISPATCHED, taking the reserved stock out of the source. */
  async dispatch(id: string) {
    await runInTransaction(async (tx) => {
      const transfer = await lockOrFail(tx, id);
      await moveTo(tx, transfer, 'DISPATCHED', { dispatchedAt: new Date() });
      for (const item of await transferRepository.findItems(tx, id)) {
        const out = await inventoryService.applyMovement(tx, {
          productId: item.productId,
          locationId: transfer.sourceLocationId,
          type: 'TRANSFER_OUT',
          quantity: item.quantityRequested,
          consumeReserved: true,
          referenceType: ReferenceType.STOCK_TRANSFER,
          referenceId: id,
          reason: reasonFor(transfer),
        });
        if (!(await transferRepository.markDispatched(tx, item.id, item.quantityRequested, out.transaction.unitCost))) {
          throw invalidState(transfer.status, 'DISPATCHED');
        }
      }
    });
    return transferService.getById(id);
  },

  /** Accounts for dispatched stock: received (added at the destination), damaged and missing (no stock added). */
  async receive(id: string, input: ReceiveTransferInput) {
    await runInTransaction(async (tx) => {
      const transfer = await lockOrFail(tx, id);
      if (!canReceive(transfer.status)) throw invalidState(transfer.status);

      const items = await transferRepository.findItems(tx, id);
      const byProduct = new Map(items.map((i) => [i.productId, i]));
      const lines = input.items.map((line, index) => {
        const item = byProduct.get(line.productId);
        if (!item) {
          throw new ValidationError('Product is not part of this transfer', [
            { location: 'body', field: `items.${index}.productId`, message: 'Not an item of this transfer' },
          ]);
        }
        return { item, line };
      });
      lines.sort((a, b) => a.item.productId.localeCompare(b.item.productId));

      for (const { item, line } of lines) {
        const total = line.quantityReceived + line.quantityDamaged + line.quantityMissing;
        const updated = await transferRepository.addAccountedQuantities(
          tx,
          item.id,
          id,
          line.quantityReceived,
          line.quantityDamaged,
          line.quantityMissing,
        );
        if (!updated) {
          const fresh = await transferRepository.findItem(tx, item.id);
          throw new ConflictError(
            'Quantities exceed what was dispatched',
            {
              dispatched: fresh?.quantityDispatched ?? item.quantityDispatched,
              alreadyAccounted: fresh ? fresh.quantityReceived + fresh.quantityDamaged + fresh.quantityMissing : 0,
              requested: total,
            },
            'OVER_RECEIPT',
          );
        }
        if (line.quantityReceived > 0) {
          await inventoryService.applyMovement(tx, {
            productId: item.productId,
            locationId: transfer.destinationLocationId,
            type: 'TRANSFER_IN',
            quantity: line.quantityReceived,
            unitCost: item.unitCost ?? undefined,
            referenceType: ReferenceType.STOCK_TRANSFER,
            referenceId: id,
            reason: reasonFor(transfer),
          });
        }
      }

      const fresh = await transferRepository.findItems(tx, id);
      const next: StockTransferStatus = nextStatusAfterReceive(fresh);
      if (next !== transfer.status) {
        await moveTo(tx, transfer, next, next === 'RECEIVED' ? { completedAt: new Date() } : {});
      }
      await outboxService.emit(tx, 'transfer.received', { id, destinationLocationId: transfer.destinationLocationId, status: next }, `transfer.received:${id}:${next}:${fresh.reduce((n, i) => n + i.quantityReceived + i.quantityDamaged + i.quantityMissing, 0)}`);
    });
    return transferService.getById(id);
  },
};
