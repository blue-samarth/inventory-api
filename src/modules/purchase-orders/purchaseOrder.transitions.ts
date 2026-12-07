import type { PurchaseOrderStatus } from '../../generated/prisma/enums';
import { ConflictError } from '../../shared/errors/AppError';

export const allowedTransitions: Readonly<Record<PurchaseOrderStatus, readonly PurchaseOrderStatus[]>> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['RECEIVED', 'CLOSED'],
  RECEIVED: [],
  CANCELLED: [],
  CLOSED: [],
};

const RECEIVABLE: readonly PurchaseOrderStatus[] = ['SUBMITTED', 'PARTIALLY_RECEIVED'];
export const OPEN_STATUSES: readonly PurchaseOrderStatus[] = ['DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED'];

export function canTransition(from: PurchaseOrderStatus, to: PurchaseOrderStatus): boolean {
  return allowedTransitions[from].includes(to);
}

export function canReceive(status: PurchaseOrderStatus): boolean {
  return RECEIVABLE.includes(status);
}

export function invalidState(from: PurchaseOrderStatus, to?: PurchaseOrderStatus): ConflictError {
  return new ConflictError(
    to ? `Cannot move purchase order from ${from} to ${to}` : `Operation not allowed in status ${from}`,
    to ? { from, to } : { status: from },
    'INVALID_STATE',
  );
}

export function assertTransition(from: PurchaseOrderStatus, to: PurchaseOrderStatus): void {
  if (!canTransition(from, to)) throw invalidState(from, to);
}

/** Status of a purchase order after a receipt: every line complete -> RECEIVED, otherwise PARTIALLY_RECEIVED. */
export function nextStatusAfterReceipt(
  items: { quantityOrdered: number; quantityReceived: number }[],
): 'RECEIVED' | 'PARTIALLY_RECEIVED' {
  return items.every((i) => i.quantityReceived === i.quantityOrdered) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
}
