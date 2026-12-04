/**
 * Seeds customers, coupons and products from prisma/seed/data.json.
 *
 * The JSON mirrors the *existing* data structures from the brief (camelCase, nested
 * discountCoupons, priceList), so this script doubles as an importer from that format.
 *
 * Idempotent: re-running upserts by natural key and refreshes only static catalogue
 * fields. Mutable state owned by the Orders module (stock levels, order counters,
 * coupon reservations / usage) is set on first insert only and never reset here;
 * use `pnpm db:reset` for a clean slate.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { loadSeedData, seedDatabase } from './seed-lib.js';

config({ path: ['.env', '../../.env'], quiet: true });

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

  try {
    await seedDatabase(prisma, await loadSeedData());
    const counts = {
      customers: await prisma.customer.count(),
      coupons: await prisma.discountCoupon.count(),
      products: await prisma.product.count(),
    };
    console.log('Seed complete:', counts);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
