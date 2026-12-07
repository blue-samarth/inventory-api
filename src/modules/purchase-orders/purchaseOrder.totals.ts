import { Prisma } from '../../generated/prisma/client';

export interface PurchaseItemInput {
  productId: string;
  quantityOrdered: number;
  unitCost?: string | undefined;
}

export interface PurchaseLine {
  productId: string;
  quantityOrdered: number;
  unitCost: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

/** Exact Decimal arithmetic. unitCost defaults to the product's cost price when the line does not set one. */
export function computePurchaseLines(
  items: PurchaseItemInput[],
  products: Map<string, { costPrice: Prisma.Decimal | string | number }>,
): { rows: PurchaseLine[]; total: Prisma.Decimal } {
  const rows = items.map((item) => {
    const unitCost = new Prisma.Decimal(item.unitCost ?? products.get(item.productId)?.costPrice ?? 0);
    return {
      productId: item.productId,
      quantityOrdered: item.quantityOrdered,
      unitCost,
      lineTotal: unitCost.mul(item.quantityOrdered),
    };
  });
  const total = rows.reduce((sum, r) => sum.add(r.lineTotal), new Prisma.Decimal(0));
  return { rows, total };
}
