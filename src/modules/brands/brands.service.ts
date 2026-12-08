import type { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { isUniqueViolation } from '../../shared/utils/prismaErrors';
import { brandRepository } from './brands.repository';
import type { CreateBrandInput, ListBrandsQuery, UpdateBrandInput } from './brands.schema';

function duplicateName(name: string): ConflictError {
  return new ConflictError('Brand name already exists', { name }, 'DUPLICATE_NAME');
}

function mapUniqueViolation(err: unknown, name: string): never {
  if (isUniqueViolation(err)) throw duplicateName(name);
  throw err;
}

async function assertNameAvailable(name: string, exceptId?: string): Promise<void> {
  const existing = await brandRepository.findByName(name);
  if (existing && existing.id !== exceptId) throw duplicateName(name);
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
    try {
      return await brandRepository.create(input);
    } catch (err) {
      return mapUniqueViolation(err, input.name);
    }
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
    try {
      return await brandRepository.update(id, input);
    } catch (err) {
      return mapUniqueViolation(err, input.name ?? '');
    }
  },

  async remove(id: string) {
    await brandService.getById(id);
    await assertNoActiveProducts(id);
    return brandRepository.update(id, { isActive: false });
  },
};
