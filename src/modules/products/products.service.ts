import { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { brandRepository } from '../brands/brands.repository';
import { categoryRepository } from '../categories/categories.repository';
import { productRepository } from './products.repository';
import type { ConvertQuery, CreateProductInput, CreateUomInput, ListProductsQuery, UpdateProductInput } from './products.schema';
import { convertQuantity, unitFactors } from './products.uom';

function invalidRef(field: 'categoryId' | 'brandId', message: string): ValidationError {
  return new ValidationError(message, [{ location: 'body', field, message }]);
}

async function assertCategoryUsable(id: string): Promise<void> {
  const category = await categoryRepository.findById(id);
  if (!category) throw invalidRef('categoryId', 'Category does not exist');
  if (!category.isActive) throw invalidRef('categoryId', 'Category is inactive');
}

async function assertBrandUsable(id: string): Promise<void> {
  const brand = await brandRepository.findById(id);
  if (!brand) throw invalidRef('brandId', 'Brand does not exist');
  if (!brand.isActive) throw invalidRef('brandId', 'Brand is inactive');
}

function duplicateSku(sku: string): ConflictError {
  return new ConflictError('SKU already exists', { sku }, 'DUPLICATE_SKU');
}

function duplicateBarcode(barcode: string): ConflictError {
  return new ConflictError('Barcode already exists', { barcode }, 'DUPLICATE_BARCODE');
}

async function assertParentUsable(parentId: string): Promise<void> {
  const parent = await productRepository.findById(parentId);
  const bad = (message: string) => new ValidationError(message, [{ location: 'body', field: 'parentId', message }]);
  if (!parent) throw bad('Parent product does not exist');
  if (!parent.isActive) throw bad('Parent product is inactive');
  if (parent.parentId) throw bad('Parent product is itself a variant; variants cannot be nested');
}

export const productService = {
  async create(input: CreateProductInput) {
    if (await productRepository.findBySku(input.sku)) throw duplicateSku(input.sku);
    if (input.barcode && (await productRepository.findByBarcode(input.barcode))) throw duplicateBarcode(input.barcode);
    if (input.parentId) await assertParentUsable(input.parentId);
    await assertCategoryUsable(input.categoryId);
    await assertBrandUsable(input.brandId);
    try {
      return await productRepository.create(input);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        if (input.barcode && (await productRepository.findByBarcode(input.barcode))) throw duplicateBarcode(input.barcode);
        throw duplicateSku(input.sku);
      }
      throw err;
    }
  },

  async getByBarcode(barcode: string) {
    const product = await productRepository.findByBarcode(barcode);
    if (!product) throw new NotFoundError('No product has this barcode');
    return product;
  },

  async listUoms(productId: string) {
    const product = await productService.getById(productId);
    return { baseUnit: product.unit, units: [{ unit: product.unit, factor: 1 }, ...(await productRepository.listUoms(productId))] };
  },

  async addUom(productId: string, input: CreateUomInput) {
    const product = await productService.getById(productId);
    if (input.unit === product.unit.toUpperCase()) {
      throw new ConflictError('This is the base unit of the product', { unit: input.unit }, 'DUPLICATE_UNIT');
    }
    try {
      return await productRepository.createUom(productId, input.unit, input.factor);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('Unit already defined for this product', { unit: input.unit }, 'DUPLICATE_UNIT');
      }
      throw err;
    }
  },

  async removeUom(productId: string, unit: string) {
    await productService.getById(productId);
    if (!(await productRepository.deleteUom(productId, unit))) throw new NotFoundError('Unit not defined for this product');
  },

  async convert(productId: string, query: ConvertQuery) {
    const product = await productService.getById(productId);
    const factors = unitFactors(product.unit, await productRepository.listUoms(productId));
    const converted = convertQuantity(factors, query.from, query.to, query.quantity);
    if (!converted) {
      throw new ValidationError('Unknown unit for this product', [{ location: 'query', field: 'from', message: `Known units: ${[...factors.keys()].join(', ')}` }]);
    }
    return { productId, quantity: query.quantity, from: query.from, to: query.to, ...converted };
  },

  /** Quantity in base units for a movement entered in `unit` (the base unit when omitted). */
  async resolveBase(productId: string, quantity: number, unit?: string) {
    if (!unit) return { quantity, factor: 1 };
    const product = await productService.getById(productId);
    const factors = unitFactors(product.unit, await productRepository.listUoms(productId));
    const factor = factors.get(unit.toUpperCase());
    if (factor === undefined) {
      throw new ValidationError('Unknown unit for this product', [{ location: 'body', field: 'unit', message: `Known units: ${[...factors.keys()].join(', ')}` }]);
    }
    return { quantity: quantity * factor, factor };
  },

  async getById(id: string) {
    const product = await productRepository.findById(id);
    if (!product) throw new NotFoundError('Product not found');
    return product;
  },

  list(query: ListProductsQuery) {
    const where: Prisma.ProductWhereInput = {
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { sku: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.parentId ? { parentId: query.parentId } : {}),
      ...(query.barcode ? { barcode: query.barcode } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return productRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdateProductInput) {
    const current = await productService.getById(id);
    if (input.categoryId && input.categoryId !== current.categoryId) {
      await assertCategoryUsable(input.categoryId);
    }
    if (input.brandId && input.brandId !== current.brandId) {
      await assertBrandUsable(input.brandId);
    }
    if (input.barcode && input.barcode !== current.barcode && (await productRepository.findByBarcode(input.barcode))) {
      throw duplicateBarcode(input.barcode);
    }
    const { variantAttributes, ...rest } = input;
    return productRepository.update(id, {
      ...rest,
      ...(variantAttributes === undefined ? {} : { variantAttributes: variantAttributes === null ? Prisma.JsonNull : variantAttributes }),
    });
  },

  async remove(id: string) {
    await productService.getById(id);
    return productRepository.update(id, { isActive: false });
  },
};
