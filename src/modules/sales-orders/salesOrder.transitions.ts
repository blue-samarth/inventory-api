import type { SalesOrderStatus } from '../../generated/prisma/enums';
import { ConflictError } from '../../shared/errors/AppError';

export const allowedTransitions: Readonly<Record<SalesOrderStatus, readonly SalesOrderStatus[]>> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['FULFILLED', 'CANCELLED'],
  FULFILLED: [],
  CANCELLED: [],
};

export function canTransition(from: SalesOrderStatus, to: SalesOrderStatus): boolean {
  return allowedTransitions[from].includes(to);
}

export function invalidState(from: SalesOrderStatus, to?: SalesOrderStatus): ConflictError {
  return new ConflictError(
    to ? `Cannot move sales order from ${from} to ${to}` : `Operation not allowed in status ${from}`,
    to ? { from, to } : { status: from },
    'INVALID_STATE',
  );
}

export function assertTransition(from: SalesOrderStatus, to: SalesOrderStatus): void {
  if (!canTransition(from, to)) throw invalidState(from, to);
}
