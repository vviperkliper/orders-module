import type { CouponOptionDto, OrderRequest } from '@fena/shared';
import { AppError } from '../../../common/errors.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import {
  assertInStock,
  evaluateCoupon,
  mergeRequestedLines,
  priceOrder,
  type CartLine,
  type CouponForPricing,
  type PricedOrder,
} from '../domain/index.js';

/** Works with the root client (quote) or inside an interactive transaction (create). */
export type Db = Prisma.TransactionClient;

export interface PreparedOrder {
  customer: { id: string; name: string; email: string };
  coupon: CouponForPricing | null;
  priced: PricedOrder;
  couponOptions: CouponOptionDto[];
}

/**
 * The single pricing path shared by POST /orders/quote and POST /orders, so the
 * totals a customer reviews are exactly the totals that get stored.
 *
 * Loads data, applies the domain rules and fails with a typed error on the first problem.
 * Stock checked here is advisory; creation re-checks it atomically while decrementing.
 */
export async function prepareOrder(db: Db, request: OrderRequest): Promise<PreparedOrder> {
  const customer = await db.customer.findUnique({
    where: { email: request.email },
    include: { coupons: { orderBy: { code: 'asc' } } },
  });
  if (!customer) {
    throw new AppError('customer_not_found', 'No customer is registered with this email', {
      email: request.email,
    });
  }

  const requested = mergeRequestedLines(request.items);
  const products = await db.product.findMany({
    where: { id: { in: requested.map((l) => l.productId) } },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const missing = requested.filter((l) => !byId.has(l.productId)).map((l) => l.productId);
  if (missing.length > 0) {
    throw new AppError('product_not_found', 'Some products do not exist', {
      productIds: missing,
    });
  }

  const lines: CartLine[] = requested.map((l) => ({
    product: byId.get(l.productId)!,
    quantity: l.quantity,
  }));

  let coupon: CouponForPricing | null = null;
  if (request.couponCode) {
    coupon = customer.coupons.find((c) => c.code === request.couponCode) ?? null;
    if (!coupon) {
      throw new AppError('coupon_not_found', `Coupon ${request.couponCode} was not found`, {
        code: request.couponCode,
      });
    }
  }

  // Pricing first (currency / coupon problems), then stock: the more fundamental error wins.
  const priced = priceOrder({ customer, lines, coupon });
  lines.forEach(assertInStock);

  const lineCategories = lines.map((l) => l.product.category);
  const couponOptions = customer.coupons.map((c): CouponOptionDto => {
    const result = evaluateCoupon(c, { customerId: customer.id, lineCategories });
    return {
      code: c.code,
      discountPercentage: c.discountPercentage,
      category: c.category,
      eligible: result.eligible,
      reason: result.eligible ? null : result.reason,
    };
  });

  return {
    customer: { id: customer.id, name: customer.name, email: customer.email },
    coupon,
    priced,
    couponOptions,
  };
}
