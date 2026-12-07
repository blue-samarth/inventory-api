import { Prisma } from '../../generated/prisma/client';
import type { PurchaseOrderStatus } from '../../generated/prisma/enums';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { nextDocumentNumber } from '../../shared/utils/documentNumber';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { inventoryRepository } from '../inventory/inventory.repository';
import { locationRepository } from '../locations/locations.repository';
import { productRepository } from '../products/products.repository';
import { supplierRepository } from '../suppliers/suppliers.repository';
import {
  purchaseOrderRepository,
  type LockedPurchaseOrder,
} from './purchase-orders.repository';
import type {
  CancelPurchaseOrderInput,
  CreatePurchaseOrderInput,
  ListPurchaseOrdersQuery,
  UpdatePurchaseOrderInput,
} from './purchase-orders.schema';
import { computePurchaseLines } from './purchaseOrder.totals';
import { assertTransition, invalidState } from './purchaseOrder.transitions';

type ItemInput = CreatePurchaseOrderInput['items'][number];
type ProductMap = Map<string, { costPrice: Prisma.Decimal }>;

function badRef(field: string, message: string): ValidationError {
  return new ValidationError(message, [{ location: 'body', field, message }]);
}

async function validateRefs(refs: { supplierId?: string | undefined; locationId?: string | undefined; items?: ItemInput[] | undefined }) {
  if (refs.supplierId) {
    const supplier = await supplierRepository.findById(refs.supplierId);
    if (!supplier) throw badRef('supplierId', 'Supplier does not exist');
    if (!supplier.isActive) throw badRef('supplierId', 'Supplier is inactive');
  }
  if (refs.locationId) {
    const location = await locationRepository.findById(refs.locationId);
    if (!location) throw badRef('destinationLocationId', 'Location does not exist');
    if (!location.isActive) throw badRef('destinationLocationId', 'Location is inactive');
  }
  const products: ProductMap = new Map();
  if (refs.items) {
    const found = await productRepository.findByIds(refs.items.map((i) => i.productId));
    const byId = new Map(found.map((p) => [p.id, p]));
    refs.items.forEach((item, index) => {
      const product = byId.get(item.productId);
      if (!product) throw badRef(`items.${index}.productId`, 'Product does not exist');
      if (!product.isActive) throw badRef(`items.${index}.productId`, 'Product is inactive');
      products.set(product.id, { costPrice: product.costPrice });
    });
  }
  return products;
}

const buildItems = computePurchaseLines;

async function lockOrFail(tx: Tx, id: string): Promise<LockedPurchaseOrder> {
  const po = await purchaseOrderRepository.lockForUpdate(tx, id);
  if (!po) throw new NotFoundError('Purchase order not found');
  return po;
}

async function transition(
  id: string,
  target: PurchaseOrderStatus,
  extra: (po: LockedPurchaseOrder) => Prisma.PurchaseOrderUncheckedUpdateManyInput = () => ({}),
  precheck?: (tx: Tx, po: LockedPurchaseOrder) => Promise<void>,
) {
  await runInTransaction(async (tx) => {
    const po = await lockOrFail(tx, id);
    assertTransition(po.status, target);
    if (precheck) await precheck(tx, po);
    const ok = await purchaseOrderRepository.compareAndSetStatus(tx, id, po.status, { status: target, ...extra(po) });
    if (!ok) throw invalidState(po.status, target);
  });
  return purchaseOrderService.getById(id);
}

export const purchaseOrderService = {
  async create(input: CreatePurchaseOrderInput) {
    const products = await validateRefs({
      supplierId: input.supplierId,
      locationId: input.destinationLocationId,
      items: input.items,
    });
    const { rows, total } = buildItems(input.items, products);
    const id = await runInTransaction(async (tx) => {
      const poNumber = await nextDocumentNumber(tx, 'PO');
      const created = await purchaseOrderRepository.create(tx, {
        poNumber,
        supplierId: input.supplierId,
        destinationLocationId: input.destinationLocationId,
        expectedDate: input.expectedDate ?? null,
        notes: input.notes ?? null,
        totalAmount: total,
        items: { create: rows },
      });
      return created.id;
    });
    return purchaseOrderService.getById(id);
  },

  async getById(id: string) {
    const po = await purchaseOrderRepository.findDetail(id);
    if (!po) throw new NotFoundError('Purchase order not found');
    const { items, receipts, ...header } = po;
    return {
      ...header,
      items: items.map((i) => ({
        id: i.id,
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        quantityOrdered: i.quantityOrdered,
        quantityReceived: i.quantityReceived,
        outstanding: i.quantityOrdered - i.quantityReceived,
        unitCost: i.unitCost,
        lineTotal: i.lineTotal,
      })),
      receipts: receipts.map((r) => ({
        id: r.id,
        receiptNumber: r.receiptNumber,
        receivedAt: r.receivedAt,
        lineCount: r.items.length,
        totalQuantity: r.items.reduce((sum, x) => sum + x.quantityReceived, 0),
      })),
    };
  },

  list(query: ListPurchaseOrdersQuery) {
    const where: Prisma.PurchaseOrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.destinationLocationId ? { destinationLocationId: query.destinationLocationId } : {}),
      ...(query.from || query.to
        ? { orderDate: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
        : {}),
      ...(query.search ? { poNumber: { contains: query.search, mode: 'insensitive' } } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return purchaseOrderRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdatePurchaseOrderInput) {
    const products = await validateRefs({
      supplierId: input.supplierId,
      locationId: input.destinationLocationId,
      items: input.items,
    });
    const built = input.items ? buildItems(input.items, products) : null;

    await runInTransaction(async (tx) => {
      const po = await lockOrFail(tx, id);
      if (po.status !== 'DRAFT') {
        throw new ConflictError('Only DRAFT purchase orders can be edited', { status: po.status }, 'INVALID_STATE');
      }
      if (built) await purchaseOrderRepository.replaceItems(tx, id, built.rows);
      await purchaseOrderRepository.updateHeader(tx, id, {
        ...(input.supplierId ? { supplierId: input.supplierId } : {}),
        ...(input.destinationLocationId ? { destinationLocationId: input.destinationLocationId } : {}),
        ...(input.expectedDate !== undefined ? { expectedDate: input.expectedDate } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(built ? { totalAmount: built.total } : {}),
      });
    });
    return purchaseOrderService.getById(id);
  },

  submit(id: string) {
    return transition(id, 'SUBMITTED', () => ({ submittedAt: new Date() }), async (tx, po) => {
      const items = await purchaseOrderRepository.findItems(tx, id);
      if (items.length === 0) throw new ValidationError('Purchase order has no items');
      const supplier = await supplierRepository.findById(po.supplierId, tx);
      if (!supplier?.isActive) throw new ConflictError('Supplier is inactive', { supplierId: po.supplierId }, 'SUPPLIER_INACTIVE');
      const location = await inventoryRepository.findLocation(tx, po.destinationLocationId);
      if (!location?.isActive) {
        throw new ConflictError('Location is inactive', { locationId: po.destinationLocationId }, 'LOCATION_INACTIVE');
      }
    });
  },

  cancel(id: string, input: CancelPurchaseOrderInput) {
    return transition(id, 'CANCELLED', (po) => ({
      cancelledAt: new Date(),
      ...(input.reason ? { notes: [po.notes, `Cancelled: ${input.reason}`].filter(Boolean).join('\n') } : {}),
    }));
  },

  close(id: string) {
    return transition(id, 'CLOSED', () => ({ closedAt: new Date() }));
  },
};
