import { prisma } from '../../config/prisma';
import { Prisma } from '../../generated/prisma/client';
import { metrics } from '../../observability/metrics';
import {
  ConflictError,
  InsufficientReservationError,
  InsufficientStockError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/AppError';
import { ReferenceType } from '../../shared/constants/references';
import { decodeCursor, toCursorPage } from '../../shared/utils/cursor';
import { toSkipTake } from '../../shared/utils/pagination';
import { runInTransaction, type Tx } from '../../shared/utils/transaction';
import { productService } from '../products/products.service';
import { costPerBaseUnit } from '../products/products.uom';
import { inventoryRepository } from './inventory.repository';
import {
  MAX_QUANTITY,
  type AdjustInput,
  type AvailabilityQuery,
  type HistoryQuery,
  type ReceiveInput,
} from './inventory.schema';

type MovementType = Prisma.InventoryTransactionCreateInput['type'];

const INCREASE_TYPES: ReadonlySet<MovementType> = new Set(['RECEIPT', 'ADJUSTMENT_IN', 'TRANSFER_IN', 'SALE_RETURN']);
const DECREASE_TYPES: ReadonlySet<MovementType> = new Set(['ADJUSTMENT_OUT', 'TRANSFER_OUT', 'SALE', 'PURCHASE_RETURN']);
const CONSUME_RESERVED_TYPES: ReadonlySet<MovementType> = new Set(['TRANSFER_OUT', 'SALE']);

export interface ApplyMovementInput {
  productId: string;
  locationId: string;
  type: MovementType;
  quantity: number;
  referenceType?: string | undefined;
  referenceId?: string | undefined;
  reason?: string | undefined;
  /** TRANSFER_OUT / SALE only: take the stock out of the reserved quantity instead of the available quantity. */
  consumeReserved?: boolean | undefined;
  /**
   * Cost per unit for increasing movements (RECEIPT, ADJUSTMENT_IN, TRANSFER_IN, SALE_RETURN). Defaults to the current
   * average cost, or the product cost price when there is no stock. Decreases always leave at the current average cost.
   */
  unitCost?: Prisma.Decimal | string | number | undefined;
}

export interface Balance {
  onHand: number;
  reserved: number;
  available: number;
}

export function toBalance(onHand: number, reserved: number): Balance {
  return { onHand, reserved, available: onHand - reserved };
}

async function assertTargetsUsable(tx: Tx, productId: string, locationId: string) {
  const [product, location] = await Promise.all([
    inventoryRepository.findProduct(tx, productId),
    inventoryRepository.findLocation(tx, locationId),
  ]);
  if (!product) throw new NotFoundError('Product not found', { productId });
  if (!location) throw new NotFoundError('Location not found', { locationId });
  if (!product.isActive) throw new ConflictError('Product is inactive', { productId }, 'PRODUCT_INACTIVE');
  if (!location.isActive) throw new ConflictError('Location is inactive', { locationId }, 'LOCATION_INACTIVE');
  return { costPrice: product.costPrice };
}

const COST_SCALE = 4;

/** Explicit cost, else the stock's current average, else the product cost price. Always rounded to 4 places. */
async function resolveIncomingCost(tx: Tx, input: ApplyMovementInput, costPrice: Prisma.Decimal): Promise<Prisma.Decimal> {
  if (input.unitCost !== undefined) {
    const explicit = new Prisma.Decimal(input.unitCost);
    if (explicit.isNegative()) throw new ValidationError('unitCost must not be negative');
    return explicit.toDecimalPlaces(COST_SCALE);
  }
  const current = await inventoryRepository.findBalance(tx, input.productId, input.locationId);
  const base = current && current.quantityOnHand > 0 ? current.averageCost : costPrice;
  return new Prisma.Decimal(base).toDecimalPlaces(COST_SCALE);
}

export const inventoryService = {
  /**
   * The ONLY entry point that changes Inventory.quantityOnHand. Must run inside a transaction
   * (see runInTransaction) so the balance change and its ledger row commit or roll back together.
   */
  async applyMovement(tx: Tx, input: ApplyMovementInput) {
    const { productId, locationId, type, quantity } = input;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new ValidationError(`Quantity must be an integer between 1 and ${MAX_QUANTITY}`);
    }
    if (input.consumeReserved && !CONSUME_RESERVED_TYPES.has(type)) {
      throw new ValidationError('consumeReserved is only allowed with TRANSFER_OUT and SALE');
    }
    // Releasing a reservation must always be possible, even for inactive products or locations.
    const target = type !== 'RELEASE' ? await assertTargetsUsable(tx, productId, locationId) : undefined;

    let balance;
    let quantityChange = 0;
    let reservedChange = 0;
    let unitCost: Prisma.Decimal | undefined;
    if (type === 'RESERVE') {
      const updated = await inventoryRepository.reserve(tx, productId, locationId, quantity);
      if (!updated) {
        const current = await inventoryRepository.findBalance(tx, productId, locationId);
        throw new InsufficientStockError(quantity, current ? current.quantityOnHand - current.quantityReserved : 0);
      }
      balance = updated;
      reservedChange = quantity;
    } else if (type === 'RELEASE') {
      const updated = await inventoryRepository.release(tx, productId, locationId, quantity);
      if (!updated) {
        const current = await inventoryRepository.findBalance(tx, productId, locationId);
        throw new InsufficientReservationError(quantity, current?.quantityReserved ?? 0);
      }
      balance = updated;
      reservedChange = -quantity;
    } else if (INCREASE_TYPES.has(type)) {
      unitCost = await resolveIncomingCost(tx, input, target!.costPrice);
      balance = await inventoryRepository.increaseOnHand(tx, productId, locationId, quantity, unitCost);
      quantityChange = quantity;
    } else if (DECREASE_TYPES.has(type) && input.consumeReserved) {
      const updated = await inventoryRepository.consumeReserved(tx, productId, locationId, quantity);
      if (!updated) {
        const current = await inventoryRepository.findBalance(tx, productId, locationId);
        throw new InsufficientReservationError(quantity, current?.quantityReserved ?? 0);
      }
      balance = updated;
      unitCost = new Prisma.Decimal(updated.averageCost);
      quantityChange = -quantity;
      reservedChange = -quantity;
    } else if (DECREASE_TYPES.has(type)) {
      const updated = await inventoryRepository.decreaseOnHand(tx, productId, locationId, quantity);
      if (!updated) {
        const current = await inventoryRepository.findBalance(tx, productId, locationId);
        const available = current ? current.quantityOnHand - current.quantityReserved : 0;
        throw new InsufficientStockError(quantity, available);
      }
      balance = updated;
      unitCost = new Prisma.Decimal(updated.averageCost);
      quantityChange = -quantity;
    } else {
      throw new ValidationError(`Movement type ${type} is not supported`);
    }

    const transaction = await inventoryRepository.createTransaction(tx, {
      productId,
      locationId,
      type,
      quantityChange,
      reservedChange,
      balanceAfter: balance.quantityOnHand,
      reservedAfter: balance.quantityReserved,
      unitCost,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      reason: input.reason,
    });
    metrics.movements.inc({ type });
    return { balance: toBalance(balance.quantityOnHand, balance.quantityReserved), transaction };
  },

  async receive(input: ReceiveInput) {
    const base = await productService.resolveBase(input.productId, input.quantity, input.unit);
    return runInTransaction((tx) =>
      inventoryService.applyMovement(tx, {
        productId: input.productId,
        locationId: input.locationId,
        type: 'RECEIPT',
        quantity: base.quantity,
        unitCost: input.unitCost === undefined ? undefined : costPerBaseUnit(input.unitCost, base.factor),
        referenceType: input.referenceId ? ReferenceType.EXTERNAL : undefined,
        referenceId: input.referenceId,
        reason: input.reason,
      }),
    );
  },

  async adjust(input: AdjustInput) {
    const base = await productService.resolveBase(input.productId, Math.abs(input.quantityChange), input.unit);
    return runInTransaction((tx) =>
      inventoryService.applyMovement(tx, {
        productId: input.productId,
        locationId: input.locationId,
        type: input.quantityChange > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
        quantity: base.quantity,
        unitCost: input.unitCost === undefined ? undefined : costPerBaseUnit(input.unitCost, base.factor),
        reason: input.reason,
      }),
    );
  },

  async getAvailability(query: AvailabilityQuery) {
    const { productId, locationId } = query;
    if (productId && locationId) {
      const row = await inventoryRepository.findBalance(prisma, productId, locationId);
      return { productId, locationId, ...toBalance(row?.quantityOnHand ?? 0, row?.quantityReserved ?? 0) };
    }
    const where: Prisma.InventoryWhereInput = {
      ...(productId ? { productId } : {}),
      ...(locationId ? { locationId } : {}),
    };
    const totals = await inventoryRepository.totals(where);
    const base = { ...(productId ? { productId } : {}), ...(locationId ? { locationId } : {}) };
    if (!productId) return { ...base, ...toBalance(totals.onHand, totals.reserved) };

    const rows = await inventoryRepository.listByProduct(productId);
    return {
      ...base,
      ...toBalance(totals.onHand, totals.reserved),
      locations: rows.map((r) => ({
        locationId: r.locationId,
        code: r.location.code,
        name: r.location.name,
        ...toBalance(r.quantityOnHand, r.quantityReserved),
      })),
    };
  },

  getHistory(query: HistoryQuery) {
    return inventoryRepository.listHistory(...historyArgs(query));
  },

  async getHistoryCursor(query: HistoryQuery) {
    const [where] = historyArgs(query);
    const rows = await inventoryRepository.listHistoryCursor(where, query.cursor ? decodeCursor(query.cursor) : undefined, query.limit);
    const page = toCursorPage(rows, query.limit);
    return { ...page, items: page.items.map(({ seq: _seq, ...rest }) => rest) };
  },
};

function historyArgs(query: HistoryQuery): [Prisma.InventoryTransactionWhereInput, number, number] {
  const where: Prisma.InventoryTransactionWhereInput = {
    ...(query.productId ? { productId: query.productId } : {}),
    ...(query.locationId ? { locationId: query.locationId } : {}),
    ...(query.type ? { type: query.type } : {}),
    ...(query.from || query.to
      ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
      : {}),
  };
  const { skip, take } = toSkipTake(query);
  return [where, skip, take];
}
