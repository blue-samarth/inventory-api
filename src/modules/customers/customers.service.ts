import type { Prisma } from '../../generated/prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { isUniqueViolation } from '../../shared/utils/prismaErrors';
import { customerRepository } from './customers.repository';
import type { CreateCustomerInput, ListCustomersQuery, UpdateCustomerInput } from './customers.schema';

const duplicateEmail = (email: string) => new ConflictError('Customer email already exists', { email }, 'DUPLICATE_EMAIL');

async function assertEmailAvailable(email: string, exceptId?: string): Promise<void> {
  const existing = await customerRepository.findByEmail(email);
  if (existing && existing.id !== exceptId) throw duplicateEmail(email);
}

export const customerService = {
  async create(input: CreateCustomerInput) {
    if (input.email) await assertEmailAvailable(input.email);
    try {
      return await customerRepository.create(input);
    } catch (err) {
      if (isUniqueViolation(err)) throw duplicateEmail(input.email ?? '');
      throw err;
    }
  },

  async getById(id: string) {
    const customer = await customerRepository.findById(id);
    if (!customer) throw new NotFoundError('Customer not found');
    return customer;
  },

  list(query: ListCustomersQuery) {
    const where: Prisma.CustomerWhereInput = {
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    };
    const { skip, take } = toSkipTake(query);
    return customerRepository.list(where, skip, take);
  },

  async update(id: string, input: UpdateCustomerInput) {
    await customerService.getById(id);
    if (input.email) await assertEmailAvailable(input.email, id);
    try {
      return await customerRepository.update(id, input);
    } catch (err) {
      if (isUniqueViolation(err)) throw duplicateEmail(input.email ?? '');
      throw err;
    }
  },

  async remove(id: string) {
    await customerService.getById(id);
    return customerRepository.update(id, { isActive: false });
  },
};
