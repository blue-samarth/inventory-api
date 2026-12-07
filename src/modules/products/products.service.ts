import { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { brandRepository } from '../brands/brands.repository';
import { categoryRepository } from '../categories/categories.repository';
import { productRepository } from './products.repository';
import type { CreateProductInput, ListProductsQuery, UpdateProductInput } from './products.schema';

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

export const productService = {
  async create(input: CreateProductInput) {
    if (await productRepository.findBySku(input.sku)) throw duplicateSku(input.sku);
    await assertCategoryUsable(input.categoryId);
    await assertBrandUsable(input.brandId);
    try {
      return await productRepository.create(input);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw duplicateSku(input.sku);
      }
      throw err;
    }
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
    return productRepository.update(id, input);
  },

  async remove(id: string) {
    await productService.getById(id);
    return productRepository.update(id, { isActive: false });
  },
};
