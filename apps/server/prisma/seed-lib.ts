/**
 * Seed logic shared by the `db:seed` script and the integration tests.
 * Input mirrors the brief's existing customer / product structures; see seed.ts.
 */
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { CURRENCIES, DELIVERY_COUNTRIES, PRODUCT_CATEGORIES, emailSchema } from '@fena/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';

const category = z.enum(PRODUCT_CATEGORIES).nullable();
const minor = z.number().int().nonnegative();

export const seedSchema = z.object({
  customers: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      email: emailSchema,
      deliveryCountry: z.enum(DELIVERY_COUNTRIES),
      orderCurrency: z.enum(CURRENCIES),
      completedOrdersCount: z.number().int().nonnegative(),
      abandonedOrdersCount: z.number().int().nonnegative(),
      discountCoupons: z.array(
        z.object({
          code: z.string().trim().toUpperCase().min(1),
          expired: z.boolean(),
          discountPercentage: z.number().int().min(1).max(100),
          category,
        }),
      ),
    }),
  ),
  products: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      shortDescription: z.string(),
      inStock: z.number().int(),
      allowSellingWhenOutOfStock: z.boolean(),
      category,
      priceList: z.object({ gbpMinor: minor.optional(), eurMinor: minor.optional() }),
    }),
  ),
});

export type SeedData = z.infer<typeof seedSchema>;

export async function loadSeedData(): Promise<SeedData> {
  const raw = JSON.parse(await readFile(new URL('./seed/data.json', import.meta.url), 'utf8'));
  return seedSchema.parse(raw);
}

/** Idempotent upsert: static catalogue fields are refreshed, live state (stock, counters, coupon usage) is not. */
export async function seedDatabase(prisma: PrismaClient, data: SeedData): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const { discountCoupons, ...c } of data.customers) {
      await tx.customer.upsert({
        where: { id: c.id },
        create: c,
        // counters belong to the Orders module after the first import
        update: {
          name: c.name,
          email: c.email,
          deliveryCountry: c.deliveryCountry,
          orderCurrency: c.orderCurrency,
        },
      });

      for (const coupon of discountCoupons) {
        const fields = {
          expired: coupon.expired,
          discountPercentage: coupon.discountPercentage,
          category: coupon.category,
        };
        await tx.discountCoupon.upsert({
          where: { customerId_code: { customerId: c.id, code: coupon.code } },
          create: { customerId: c.id, code: coupon.code, ...fields },
          update: fields, // reservation / usage state is left untouched
        });
      }
    }

    for (const { priceList, ...p } of data.products) {
      const fields = {
        name: p.name,
        shortDescription: p.shortDescription,
        allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
        category: p.category,
        priceGbpMinor: priceList.gbpMinor ?? null,
        priceEurMinor: priceList.eurMinor ?? null,
      };
      await tx.product.upsert({
        where: { id: p.id },
        create: { id: p.id, inStock: p.inStock, ...fields },
        update: fields, // stock is live data: never overwritten by a re-seed
      });
    }
  });
}
