import { prisma } from '../../src/config/prisma';
import type { Prisma } from '../../src/generated/prisma/client';

let counter = 0;
const next = (): number => {
  counter += 1;
  return counter;
};

export function createCategory(overrides: Partial<Prisma.CategoryCreateInput> = {}) {
  return prisma.category.create({ data: { name: `Category ${next()}`, ...overrides } });
}

export function createBrand(overrides: Partial<Prisma.BrandCreateInput> = {}) {
  return prisma.brand.create({ data: { name: `Brand ${next()}`, ...overrides } });
}

export async function createProduct(overrides: Partial<Prisma.ProductUncheckedCreateInput> = {}) {
  const categoryId = overrides.categoryId ?? (await createCategory()).id;
  const brandId = overrides.brandId ?? (await createBrand()).id;
  const n = next();
  return prisma.product.create({
    data: {
      sku: `SKU-F${n}`,
      name: `Product ${n}`,
      unitPrice: '10.00',
      costPrice: '5.00',
      ...overrides,
      categoryId,
      brandId,
    },
  });
}

export function createLocation(overrides: Partial<Prisma.LocationCreateInput> = {}) {
  const n = next();
  return prisma.location.create({
    data: { code: `LOC-${n}`, name: `Location ${n}`, type: 'STORE', ...overrides },
  });
}

export function createSupplier(overrides: Partial<Prisma.SupplierCreateInput> = {}) {
  const n = next();
  return prisma.supplier.create({ data: { code: `SUP-${n}`, name: `Supplier ${n}`, ...overrides } });
}

export function createCustomer(overrides: Partial<Prisma.CustomerCreateInput> = {}) {
  return prisma.customer.create({ data: { name: `Customer ${next()}`, ...overrides } });
}
