import type { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { categoryRepository } from './categories.repository';
import type { CreateCategoryInput, ListCategoriesQuery, UpdateCategoryInput } from './categories.schema';

async function assertNameAvailable(name: string, exceptId?: string): Promise<void> {
  const existing = await categoryRepository.findByName(name);
  if (existing && existing.id !== exceptId) {
    throw new ConflictError('Category name already exists', { name }, 'DUPLICATE_NAME');
  }
}

async function assertNoActiveProducts(id: string): Promise<void> {
  const count = await categoryRepository.countActiveProducts(id);
  if (count > 0) {
    throw new ConflictError('Category has active products', { activeProducts: count }, 'CATEGORY_IN_USE');
  }
}

export const categoryService = {
  async create(input: CreateCategoryInput) {
    await assertNameAvailable(input.name);
    return categoryRepository.create(input);
  },

  async getById(id: string) {
    const category = await categoryRepository.findById(id);
    if (!category) throw new NotFoundError('Category not found');
    return category;
  },

  list(query: ListCategoriesQuery) {
    const where: Prisma.CategoryWhereInput = {
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return categoryRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdateCategoryInput) {
    await categoryService.getById(id);
    if (input.name !== undefined) await assertNameAvailable(input.name, id);
    if (input.isActive === false) await assertNoActiveProducts(id);
    return categoryRepository.update(id, input);
  },

  async remove(id: string) {
    await categoryService.getById(id);
    await assertNoActiveProducts(id);
    return categoryRepository.update(id, { isActive: false });
  },
};
