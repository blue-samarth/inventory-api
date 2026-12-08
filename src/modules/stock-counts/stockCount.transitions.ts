import type { StockCountStatus } from '../../generated/prisma/enums';
import { ConflictError } from '../../shared/errors/AppError';

export const allowedTransitions: Readonly<Record<StockCountStatus, readonly StockCountStatus[]>> = {
  OPEN: ['POSTED', 'CANCELLED'],
  POSTED: [],
  CANCELLED: [],
};

export const canTransition = (from: StockCountStatus, to: StockCountStatus): boolean => allowedTransitions[from].includes(to);

export function invalidState(from: StockCountStatus, to?: StockCountStatus): ConflictError {
  return new ConflictError(
    to ? `Cannot move stock count from ${from} to ${to}` : `Operation not allowed in status ${from}`,
    to ? { from, to } : { status: from },
    'INVALID_STATE',
  );
}

export function assertTransition(from: StockCountStatus, to: StockCountStatus): void {
  if (!canTransition(from, to)) throw invalidState(from, to);
}

export interface CountLine {
  productId: string;
  systemQuantity: number;
  countedQuantity: number | null;
}

/** Signed variance of a counted line (counted minus system); null while the line is not counted yet. */
export const varianceOf = (line: CountLine): number | null =>
  line.countedQuantity === null ? null : line.countedQuantity - line.systemQuantity;
