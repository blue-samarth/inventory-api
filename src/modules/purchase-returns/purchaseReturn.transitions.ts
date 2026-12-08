import type { PurchaseReturnStatus } from '../../generated/prisma/enums';
import { ConflictError } from '../../shared/errors/AppError';

export const allowedTransitions: Readonly<Record<PurchaseReturnStatus, readonly PurchaseReturnStatus[]>> = {
  DRAFT: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['CREDITED'],
  CREDITED: [],
  CANCELLED: [],
};

export const canTransition = (from: PurchaseReturnStatus, to: PurchaseReturnStatus): boolean => allowedTransitions[from].includes(to);

export function invalidState(from: PurchaseReturnStatus, to?: PurchaseReturnStatus): ConflictError {
  return new ConflictError(
    to ? `Cannot move purchase return from ${from} to ${to}` : `Operation not allowed in status ${from}`,
    to ? { from, to } : { status: from },
    'INVALID_STATE',
  );
}

export function assertTransition(from: PurchaseReturnStatus, to: PurchaseReturnStatus): void {
  if (!canTransition(from, to)) throw invalidState(from, to);
}

/** Units still returnable for a PO line: received minus what is already on non-cancelled returns. */
export const returnableQuantity = (received: number, alreadyReturned: number): number => Math.max(0, received - alreadyReturned);
