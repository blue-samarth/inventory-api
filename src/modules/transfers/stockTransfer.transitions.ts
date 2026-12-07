import type { StockTransferStatus } from '../../generated/prisma/enums';
import { ConflictError } from '../../shared/errors/AppError';

export const allowedTransitions: Readonly<Record<StockTransferStatus, readonly StockTransferStatus[]>> = {
  DRAFT: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['PARTIALLY_RECEIVED', 'RECEIVED'],
  PARTIALLY_RECEIVED: ['RECEIVED'],
  REJECTED: [],
  RECEIVED: [],
  CANCELLED: [],
};

const RECEIVABLE: readonly StockTransferStatus[] = ['DISPATCHED', 'PARTIALLY_RECEIVED'];

export function canTransition(from: StockTransferStatus, to: StockTransferStatus): boolean {
  return allowedTransitions[from].includes(to);
}

export function canReceive(status: StockTransferStatus): boolean {
  return RECEIVABLE.includes(status);
}

export function invalidState(from: StockTransferStatus, to?: StockTransferStatus): ConflictError {
  return new ConflictError(
    to ? `Cannot move transfer from ${from} to ${to}` : `Operation not allowed in status ${from}`,
    to ? { from, to } : { status: from },
    'INVALID_STATE',
  );
}

export function assertTransition(from: StockTransferStatus, to: StockTransferStatus): void {
  if (!canTransition(from, to)) throw invalidState(from, to);
}

/** Status after a receive call: every line fully accounted for (received + damaged + missing == dispatched) -> RECEIVED. */
export function nextStatusAfterReceive(
  items: { quantityDispatched: number; quantityReceived: number; quantityDamaged: number; quantityMissing: number }[],
): 'RECEIVED' | 'PARTIALLY_RECEIVED' {
  return items.every((i) => i.quantityReceived + i.quantityDamaged + i.quantityMissing === i.quantityDispatched)
    ? 'RECEIVED'
    : 'PARTIALLY_RECEIVED';
}
