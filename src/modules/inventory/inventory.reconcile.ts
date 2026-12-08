import { Prisma } from '../../generated/prisma/client';

export interface LedgerEntry {
  seq: bigint;
  quantityChange: number;
  reservedChange: number;
  balanceAfter: number;
  reservedAfter: number;
  unitCost: Prisma.Decimal | null;
}

export interface BalanceSnapshot {
  quantityOnHand: number;
  quantityReserved: number;
  averageCost: Prisma.Decimal;
}

export interface ReconciliationIssue {
  code: 'ON_HAND_MISMATCH' | 'RESERVED_MISMATCH' | 'AVERAGE_COST_MISMATCH' | 'CHAIN_BROKEN' | 'INVARIANT_VIOLATED';
  message: string;
  expected?: string | number;
  actual?: string | number;
  seq?: string;
}

const COST_SCALE = 4;
const ROUND_HALF_UP = 4;

/**
 * Replays the append-only ledger of ONE (product, location) in seq order and compares the result with the stored balance.
 * Pure: no database access. Weighted average cost uses exactly the formula applied by the atomic SQL increase.
 */
export function reconcilePair(balance: BalanceSnapshot, ledger: LedgerEntry[]): ReconciliationIssue[] {
  const issues: ReconciliationIssue[] = [];
  let onHand = 0;
  let reserved = 0;
  let average = new Prisma.Decimal(0);
  let chainReported = false;

  for (const row of ledger) {
    if (row.quantityChange > 0) {
      const cost = row.unitCost ?? new Prisma.Decimal(0);
      average = average
        .mul(onHand)
        .add(cost.mul(row.quantityChange))
        .div(onHand + row.quantityChange)
        .toDecimalPlaces(COST_SCALE, ROUND_HALF_UP);
    }
    onHand += row.quantityChange;
    reserved += row.reservedChange;

    if (!chainReported && (row.balanceAfter !== onHand || row.reservedAfter !== reserved)) {
      chainReported = true;
      issues.push({
        code: 'CHAIN_BROKEN',
        message: 'balanceAfter/reservedAfter of a ledger row does not equal the running total of the rows before it',
        expected: `${onHand}/${reserved}`,
        actual: `${row.balanceAfter}/${row.reservedAfter}`,
        seq: row.seq.toString(),
      });
    }
    if (onHand < 0 || reserved < 0 || reserved > onHand) {
      issues.push({
        code: 'INVARIANT_VIOLATED',
        message: 'Running balance went negative or reserved exceeded on hand',
        expected: 'onHand >= reserved >= 0',
        actual: `${onHand}/${reserved}`,
        seq: row.seq.toString(),
      });
      break;
    }
  }

  if (balance.quantityOnHand !== onHand) {
    issues.push({ code: 'ON_HAND_MISMATCH', message: 'quantityOnHand differs from the sum of the ledger', expected: onHand, actual: balance.quantityOnHand });
  }
  if (balance.quantityReserved !== reserved) {
    issues.push({ code: 'RESERVED_MISMATCH', message: 'quantityReserved differs from the sum of ledger reservations', expected: reserved, actual: balance.quantityReserved });
  }
  if (!new Prisma.Decimal(balance.averageCost).equals(average)) {
    issues.push({
      code: 'AVERAGE_COST_MISMATCH',
      message: 'averageCost differs from the weighted average replayed from the ledger',
      expected: average.toFixed(COST_SCALE),
      actual: new Prisma.Decimal(balance.averageCost).toFixed(COST_SCALE),
    });
  }
  return issues;
}
