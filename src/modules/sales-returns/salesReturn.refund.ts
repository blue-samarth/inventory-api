import { Prisma } from '../../generated/prisma/client';

/**
 * Refund for `quantity` units of an order line: the line's share of what the customer actually paid, i.e. the line price
 * after the order-level discount and with the order-level tax. Rounded half up to 2 places. Never exceeds `remaining`.
 */
export function refundForLine(
  line: { lineTotal: Prisma.Decimal | string | number; quantity: number },
  quantity: number,
  order: { subtotalAmount: Prisma.Decimal | string | number; totalAmount: Prisma.Decimal | string | number },
  remaining: Prisma.Decimal,
): Prisma.Decimal {
  const subtotal = new Prisma.Decimal(order.subtotalAmount);
  if (subtotal.isZero()) return new Prisma.Decimal(0);
  const share = new Prisma.Decimal(line.lineTotal).mul(quantity).div(line.quantity);
  const refund = share.mul(order.totalAmount).div(subtotal).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return Prisma.Decimal.min(refund, remaining);
}
