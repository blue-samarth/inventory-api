import type { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { isUniqueViolation } from '../../shared/utils/prismaErrors';
import { purchaseOrderRepository } from '../purchase-orders/purchase-orders.repository';
import { supplierRepository } from './suppliers.repository';
import type { CreateSupplierInput, ListSuppliersQuery, UpdateSupplierInput } from './suppliers.schema';

const duplicateCode = (code: string) => new ConflictError('Supplier code already exists', { code }, 'DUPLICATE_CODE');
const duplicateName = (name: string) => new ConflictError('Supplier name already exists', { name }, 'DUPLICATE_NAME');

async function assertNameAvailable(name: string, exceptId?: string): Promise<void> {
  const existing = await supplierRepository.findByName(name);
  if (existing && existing.id !== exceptId) throw duplicateName(name);
}

async function assertNoOpenOrders(id: string): Promise<void> {
  const openOrders = await purchaseOrderRepository.countOpenBySupplier(id);
  if (openOrders > 0) {
    throw new ConflictError('Supplier has open purchase orders', { openOrders }, 'SUPPLIER_HAS_OPEN_ORDERS');
  }
}

async function mapUniqueViolation(err: unknown, code: string | undefined, name: string | undefined): Promise<never> {
  if (!isUniqueViolation(err)) throw err;
  if (code && (await supplierRepository.findByCode(code))) throw duplicateCode(code);
  throw duplicateName(name ?? '');
}

export const supplierService = {
  async create(input: CreateSupplierInput) {
    if (await supplierRepository.findByCode(input.code)) throw duplicateCode(input.code);
    await assertNameAvailable(input.name);
    try {
      return await supplierRepository.create(input);
    } catch (err) {
      return await mapUniqueViolation(err, input.code, input.name);
    }
  },

  async getById(id: string) {
    const supplier = await supplierRepository.findById(id);
    if (!supplier) throw new NotFoundError('Supplier not found');
    return supplier;
  },

  list(query: ListSuppliersQuery) {
    const where: Prisma.SupplierWhereInput = {
      ...(query.search
        ? {
            OR: [
              { code: { contains: query.search, mode: 'insensitive' } },
              { name: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return supplierRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdateSupplierInput) {
    await supplierService.getById(id);
    if (input.name !== undefined) await assertNameAvailable(input.name, id);
    if (input.isActive === false) await assertNoOpenOrders(id);
    try {
      return await supplierRepository.update(id, input);
    } catch (err) {
      return await mapUniqueViolation(err, undefined, input.name);
    }
  },

  async remove(id: string) {
    await supplierService.getById(id);
    await assertNoOpenOrders(id);
    return supplierRepository.update(id, { isActive: false });
  },
};
