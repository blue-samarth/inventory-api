import { Prisma } from '../../generated/prisma/client';

/** Units of one product: its base unit (factor 1) plus any alternative units with their factors. */
export type UnitFactors = ReadonlyMap<string, number>;

export function unitFactors(baseUnit: string, uoms: { unit: string; factor: number }[]): UnitFactors {
  return new Map<string, number>([[baseUnit.toUpperCase(), 1], ...uoms.map((u) => [u.unit, u.factor] as [string, number])]);
}

/** Whole base units for `quantity` of `unit`. Returns null when the unit is unknown for the product. */
export function toBaseQuantity(factors: UnitFactors, unit: string, quantity: number): number | null {
  const factor = factors.get(unit.toUpperCase());
  return factor === undefined ? null : quantity * factor;
}

/** Converts between any two known units with exact decimal arithmetic. */
export function convertQuantity(
  factors: UnitFactors,
  from: string,
  to: string,
  quantity: number,
): { result: string; exact: boolean } | null {
  const a = factors.get(from.toUpperCase());
  const b = factors.get(to.toUpperCase());
  if (a === undefined || b === undefined) return null;
  const result = new Prisma.Decimal(quantity).mul(a).div(b);
  return { result: result.toFixed(), exact: result.isInteger() };
}

/** Cost per base unit when the caller states the cost per `unit`. */
export function costPerBaseUnit(costPerUnit: Prisma.Decimal | string | number, factor: number): Prisma.Decimal {
  return new Prisma.Decimal(costPerUnit).div(factor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}
