/**
 * Prepares a disposable database for automated tests (used by the e2e stack):
 * create it if missing → apply the real migrations → truncate → seed.
 *
 * Guarded: refuses any database whose name doesn't end in `_test` or `_e2e`, so it can never
 * wipe the development database by accident.
 *
 *   DATABASE_URL=postgresql://…/fena_orders_e2e pnpm exec tsx prisma/prepare-test-db.ts
 */
import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { loadSeedData, seedDatabase } from './seed-lib.js';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!/^[a-z0-9_]+_(test|e2e)$/.test(dbName)) {
    throw new Error(`Refusing to prepare "${dbName}": test databases must end with _test or _e2e`);
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  adminUrl.search = '';
  const admin = new PrismaClient({
    adapter: new PrismaPg({ connectionString: adminUrl.toString() }),
  });
  try {
    const exists = await admin.$queryRaw<
      unknown[]
    >`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;
    if (exists.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.$disconnect();
  }

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    env: process.env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    await prisma.$executeRawUnsafe(`
      TRUNCATE orders, order_items, payment_attempts, refunds, notifications,
               outbox_events, idempotency_keys, discount_coupons, products, customers
      RESTART IDENTITY CASCADE`);
    await seedDatabase(prisma, await loadSeedData());
  } finally {
    await prisma.$disconnect();
  }
  console.log(`Test database ${dbName} is ready`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
