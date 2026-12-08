import type { Prisma } from '../../generated/prisma/client';
import type { StockCountStatus } from '../../generated/prisma/enums';
import { ReferenceType } from '../../shared/constants/references';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { inventoryService } from '../inventory/inventory.service';
import { locationRepository } from '../locations/locations.repository';
import { outboxService } from '../outbox/outbox.service';
import { productRepository } from '../products/products.repository';
import { stockCountRepository, type LockedStockCount } from './stock-counts.repository';
import type { CreateStockCountInput, ListStockCountsQuery, RecordCountsInput } from './stock-counts.schema';
import { assertTransition, invalidState, varianceOf } from './stockCount.transitions';

async function lockOrFail(tx: Tx, id: string): Promise<LockedStockCount> {
  const count = await stockCountRepository.lockForUpdate(tx, id);
  if (!count) throw new NotFoundError('Stock count not found');
  return count;
}

async function moveTo(tx: Tx, count: LockedStockCount, target: StockCountStatus, data: Prisma.StockCountUncheckedUpdateManyInput) {
  assertTransition(count.status, target);
  if (!(await stockCountRepository.compareAndSetStatus(tx, count.id, count.status, { status: target, ...data }))) {
    throw invalidState(count.status, target);
  }
}

export const stockCountService = {
  /** Opens a count and snapshots the system quantity of each line. */
  async create(input: CreateStockCountInput) {
    const location = await locationRepository.findById(input.locationId);
    if (!location) throw new ValidationError('Location does not exist', [{ location: 'body', field: 'locationId', message: 'Location does not exist' }]);
    if (!location.isActive) throw new ValidationError('Location is inactive', [{ location: 'body', field: 'locationId', message: 'Location is inactive' }]);

    const id = await runInTransaction(async (tx) => {
      const snapshot = await stockCountRepository.snapshotLines(tx, input.locationId, input.productIds);
      const onHand = new Map(snapshot.map((r) => [r.productId, r.quantityOnHand]));
      let lines: { productId: string; systemQuantity: number }[];
      if (input.productIds) {
        const found = new Set((await productRepository.findByIds(input.productIds)).map((p) => p.id));
        const missing = input.productIds.filter((p) => !found.has(p));
        if (missing.length > 0) throw new ValidationError('Unknown products', [{ location: 'body', field: 'productIds', message: `Not found: ${missing.join(', ')}` }]);
        lines = [...input.productIds].sort().map((productId) => ({ productId, systemQuantity: onHand.get(productId) ?? 0 }));
      } else {
        lines = snapshot.map((r) => ({ productId: r.productId, systemQuantity: r.quantityOnHand }));
      }
      if (lines.length === 0) throw new ConflictError('Nothing to count at this location', undefined, 'EMPTY_COUNT');

      const count = await stockCountRepository.create(tx, {
        countNumber: await nextDocumentNumber(tx, 'CNT'),
        locationId: input.locationId,
        notes: input.notes ?? null,
      });
      await stockCountRepository.addItems(tx, count.id, lines);
      return count.id;
    });
    return stockCountService.getById(id);
  },

  async getById(id: string) {
    const count = await stockCountRepository.findDetail(id);
    if (!count) throw new NotFoundError('Stock count not found');
    const { items, ...header } = count;
    return {
      ...header,
      items: items.map((i) => ({
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        systemQuantity: i.systemQuantity,
        countedQuantity: i.countedQuantity,
        variance: varianceOf(i),
      })),
    };
  },

  list(query: ListStockCountsQuery) {
    const where: Prisma.StockCountWhereInput = {
      ...(query.locationId ? { locationId: query.locationId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return stockCountRepository.list(where, skip, take);
  },

  /** Records physical counts; may be called repeatedly until the count is posted. */
  async record(id: string, input: RecordCountsInput) {
    await runInTransaction(async (tx) => {
      const count = await lockOrFail(tx, id);
      if (count.status !== 'OPEN') throw invalidState(count.status);
      for (const [index, line] of input.items.entries()) {
        if (!(await stockCountRepository.setCounted(tx, id, line.productId, line.countedQuantity))) {
          throw new ValidationError('Product is not part of this count', [{ location: 'body', field: `items.${index}.productId`, message: 'Not a line of this count' }]);
        }
      }
    });
    return stockCountService.getById(id);
  },

  /**
   * Posts the variances as stock adjustments. Every line must be counted. The variance is relative to the snapshot, so
   * sales and receipts that happened since the count was opened are preserved. A shortfall that would cut into reserved
   * stock fails the whole post (409 INSUFFICIENT_STOCK) and nothing changes.
   */
  async post(id: string) {
    await runInTransaction(async (tx) => {
      const count = await lockOrFail(tx, id);
      assertTransition(count.status, 'POSTED');
      const items = await stockCountRepository.findItems(tx, id);
      const uncounted = items.filter((i) => i.countedQuantity === null).map((i) => i.productId);
      if (uncounted.length > 0) {
        throw new ConflictError('Every line must be counted before posting', { uncounted }, 'COUNT_INCOMPLETE');
      }
      await moveTo(tx, count, 'POSTED', { postedAt: new Date() });
      let adjustments = 0;
      for (const item of items) {
        const variance = varianceOf(item)!;
        if (variance === 0) continue;
        await inventoryService.applyMovement(tx, {
          productId: item.productId,
          locationId: count.locationId,
          type: variance > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          quantity: Math.abs(variance),
          referenceType: ReferenceType.STOCK_COUNT,
          referenceId: id,
          reason: `Stock count ${count.countNumber}`,
        });
        adjustments++;
      }
      await outboxService.emit(tx, 'stock_count.posted', { id, countNumber: count.countNumber, locationId: count.locationId, adjustments }, `stock_count.posted:${id}`);
    });
    return stockCountService.getById(id);
  },

  async cancel(id: string) {
    await runInTransaction(async (tx) => {
      const count = await lockOrFail(tx, id);
      await moveTo(tx, count, 'CANCELLED', { cancelledAt: new Date() });
    });
    return stockCountService.getById(id);
  },
};
