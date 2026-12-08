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

export interface OrderTotals {
  rows: ComputedLine[];
  subtotal: Prisma.Decimal;
  discount: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  tax: Prisma.Decimal;
  total: Prisma.Decimal;
}

/**
 * Exact Decimal arithmetic only: never JS floats.
 * total = subtotal - discount + tax, where tax = (subtotal - discount) * taxRate% rounded half up to 2 places.
 * Throws RangeError when the discount exceeds the subtotal (callers turn it into a validation error).
 */
export function computeOrderTotals(
  lines: PricedLine[],
  discountAmount: Prisma.Decimal | string | number = 0,
  taxRatePercent: Prisma.Decimal | string | number = 0,
): OrderTotals {
  const rows = lines.map((line) => {
    const unitPrice = new Prisma.Decimal(line.unitPrice);
    return { unitPrice, quantity: line.quantity, lineTotal: unitPrice.mul(line.quantity) };
  });
  const subtotal = rows.reduce((sum, row) => sum.add(row.lineTotal), new Prisma.Decimal(0));
  const discount = new Prisma.Decimal(discountAmount);
  const taxRate = new Prisma.Decimal(taxRatePercent);
  if (discount.isNegative() || discount.greaterThan(subtotal)) throw new RangeError('Discount must be between 0 and the subtotal');
  if (taxRate.isNegative() || taxRate.greaterThan(100)) throw new RangeError('Tax rate must be between 0 and 100');
  const taxable = subtotal.sub(discount);
  const tax = taxable.mul(taxRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { rows, subtotal, discount, taxRate, tax, total: taxable.add(tax) };
}
