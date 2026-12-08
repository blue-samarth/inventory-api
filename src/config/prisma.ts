import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { env } from './env';

const adapter = new PrismaPg({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  ...(env.DB_STATEMENT_TIMEOUT_MS > 0 ? { statement_timeout: env.DB_STATEMENT_TIMEOUT_MS } : {}),
});

export const prisma = new PrismaClient({ adapter });
