import 'dotenv/config';
import { execSync } from 'node:child_process';
import { afterAll } from 'vitest';

const testUrl = process.env['DATABASE_URL_TEST'];
if (!testUrl) throw new Error('DATABASE_URL_TEST is not set');

process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';
process.env['DATABASE_URL'] = testUrl;
process.env['RATE_LIMIT_MAX'] = '0';

if (!process.env['TEST_DB_MIGRATED']) {
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
  process.env['TEST_DB_MIGRATED'] = '1';
}

export async function truncateAll(): Promise<void> {
  const { prisma } = await import('../src/config/prisma');
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"${r.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

afterAll(async () => {
  const { prisma } = await import('../src/config/prisma');
  await prisma.$disconnect();
});
