import type { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { inventoryRepository } from '../inventory/inventory.repository';
import { locationRepository } from './locations.repository';
import type {
  CreateLocationInput,
  ListLocationInventoryQuery,
  ListLocationsQuery,
  UpdateLocationInput,
} from './locations.schema';

async function assertCodeAvailable(code: string, exceptId?: string): Promise<void> {
  const existing = await locationRepository.findByCode(code);
  if (existing && existing.id !== exceptId) {
    throw new ConflictError('Location code already exists', { code }, 'DUPLICATE_CODE');
  }
}

export const locationService = {
  async create(input: CreateLocationInput) {
    await assertCodeAvailable(input.code);
    return locationRepository.create(input);
  },

  async getById(id: string) {
    const location = await locationRepository.findById(id);
    if (!location) throw new NotFoundError('Location not found');
    return location;
  },

  list(query: ListLocationsQuery) {
    const where: Prisma.LocationWhereInput = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { code: { contains: query.search, mode: 'insensitive' } },
              { city: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const { skip, take } = toSkipTake(query);
    return locationRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdateLocationInput) {
    await locationService.getById(id);
    if (input.code !== undefined) await assertCodeAvailable(input.code, id);
    return locationRepository.update(id, input);
  },

  async setActive(id: string, isActive: boolean) {
    const location = await locationService.getById(id);
    if (location.isActive === isActive) return location;
    if (!isActive) {
      const totals = await inventoryRepository.totals({ locationId: id });
      if (totals.onHand > 0 || totals.reserved > 0) {
        throw new ConflictError('Location still holds stock', totals, 'LOCATION_HAS_STOCK');
      }
    }
    return locationRepository.update(id, { isActive });
  },

  async getInventory(id: string, query: ListLocationInventoryQuery) {
    await locationService.getById(id);
    const { skip, take } = toSkipTake(query);
    return inventoryRepository.listByLocation(id, {
      ...(query.search ? { search: query.search } : {}),
      lowStockOnly: query.lowStockOnly === true,
      skip,
      take,
    });
  },
};
