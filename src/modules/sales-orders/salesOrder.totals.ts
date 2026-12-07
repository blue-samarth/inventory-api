import { Prisma } from '../../generated/prisma/client';

export interface PricedLine {
  unitPrice: Prisma.Decimal | string | number;
  quantity: number;
}

export interface ComputedLine {
  unitPrice: Prisma.Decimal;
  quantity: number;
  lineTotal: Prisma.Decimal;
}

/** Exact Decimal arithmetic only: never JS floats. */
export function computeOrderTotals(lines: PricedLine[]): { rows: ComputedLine[]; total: Prisma.Decimal } {
  const rows = lines.map((line) => {
    const unitPrice = new Prisma.Decimal(line.unitPrice);
    return { unitPrice, quantity: line.quantity, lineTotal: unitPrice.mul(line.quantity) };
  });
  const total = rows.reduce((sum, row) => sum.add(row.lineTotal), new Prisma.Decimal(0));
  return { rows, total };
}
