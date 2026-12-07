import type { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { brandRepository } from './brands.repository';
import type { CreateBrandInput, ListBrandsQuery, UpdateBrandInput } from './brands.schema';

async function assertNameAvailable(name: string, exceptId?: string): Promise<void> {
  const existing = await brandRepository.findByName(name);
  if (existing && existing.id !== exceptId) {
    throw new ConflictError('Brand name already exists', { name }, 'DUPLICATE_NAME');
  }
}

async function assertNoActiveProducts(id: string): Promise<void> {
  const count = await brandRepository.countActiveProducts(id);
  if (count > 0) {
    throw new ConflictError('Brand has active products', { activeProducts: count }, 'BRAND_IN_USE');
  }
}

export const brandService = {
  async create(input: CreateBrandInput) {
    await assertNameAvailable(input.name);
    return brandRepository.create(input);
  },

  async getById(id: string) {
    const brand = await brandRepository.findById(id);
    if (!brand) throw new NotFoundError('Brand not found');
    return brand;
  },

  list(query: ListBrandsQuery) {
    const where: Prisma.BrandWhereInput = {
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return brandRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdateBrandInput) {
    await brandService.getById(id);
    if (input.name !== undefined) await assertNameAvailable(input.name, id);
    if (input.isActive === false) await assertNoActiveProducts(id);
    return brandRepository.update(id, input);
  },

  async remove(id: string) {
    await brandService.getById(id);
    await assertNoActiveProducts(id);
    return brandRepository.update(id, { isActive: false });
  },
};
