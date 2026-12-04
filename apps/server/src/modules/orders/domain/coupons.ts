import type { CouponIneligibilityReason, ProductCategory } from '@fena/shared';
import { DomainError } from './errors.js';
import type { CouponForPricing } from './types.js';

export type CouponEligibility =
  { eligible: true } | { eligible: false; reason: CouponIneligibilityReason };

export interface CouponContext {
  customerId: string;
  /** Categories of the lines in the cart (null = uncategorised product). */
  lineCategories: readonly (ProductCategory | null)[];
}

/**
 * Business rules (assumptions documented in DECISIONS.md):
 * - a coupon can only be used by the customer it belongs to;
 * - expired coupons are never eligible;
 * - coupons are single-use: consumed on payment, held (reserved) by an unpaid order;
 * - a category coupon needs at least one line of that category; it then discounts only
 *   those lines. A coupon with category null discounts the whole order.
 * Checks run in this order so the reason shown is the most fundamental one.
 */
export function evaluateCoupon(coupon: CouponForPricing, ctx: CouponContext): CouponEligibility {
  if (coupon.customerId !== ctx.customerId) return { eligible: false, reason: 'not_owned' };
  if (coupon.expired) return { eligible: false, reason: 'expired' };
  if (coupon.usedAt !== null) return { eligible: false, reason: 'used' };
  if (coupon.reservedByOrderId !== null) return { eligible: false, reason: 'reserved' };
  if (coupon.category !== null && !ctx.lineCategories.includes(coupon.category)) {
    return { eligible: false, reason: 'no_matching_lines' };
  }
  return { eligible: true };
}

export function assertCouponEligible(coupon: CouponForPricing, ctx: CouponContext): void {
  const result = evaluateCoupon(coupon, ctx);
  if (!result.eligible) {
    throw new DomainError('coupon_not_eligible', `Coupon ${coupon.code} cannot be applied`, {
      code: coupon.code,
      reason: result.reason,
    });
  }
}

export function couponAppliesTo(
  coupon: Pick<CouponForPricing, 'category'>,
  lineCategory: ProductCategory | null,
): boolean {
  return coupon.category === null || coupon.category === lineCategory;
}
