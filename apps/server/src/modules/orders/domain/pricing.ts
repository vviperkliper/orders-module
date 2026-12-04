import type { Currency, DeliveryCountry, ProductCategory } from '@fena/shared';
import { assertPurchasable } from './cart.js';
import { assertCouponEligible, couponAppliesTo } from './coupons.js';
import { applyRate, percentToBp } from './money.js';
import type { CartLine, CouponForPricing, CustomerForPricing } from './types.js';
import { vatRateFor } from './vat.js';

export interface PricedLine {
  productId: string;
  productName: string;
  category: ProductCategory | null;
  unitPriceMinor: number;
  quantity: number;
  lineSubtotalMinor: number;
  lineDiscountMinor: number;
  lineVatMinor: number;
  lineTotalMinor: number;
}

export interface AppliedCoupon {
  id: string;
  code: string;
  percentage: number;
  category: ProductCategory | null;
}

export interface PricedOrder {
  currency: Currency;
  deliveryCountry: DeliveryCountry;
  vatRateBp: number;
  coupon: AppliedCoupon | null;
  lines: PricedLine[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
}

export interface PriceOrderInput {
  customer: CustomerForPricing;
  lines: readonly CartLine[];
  coupon?: CouponForPricing | null;
}

/**
 * Prices an order. Rules (see DECISIONS.md):
 * - currency comes from the customer's orderCurrency, VAT rate from their delivery country;
 * - prices are net (ex-VAT) minor units;
 * - per line: discount = round(subtotal × coupon %) on eligible lines only,
 *   VAT = round((subtotal − discount) × VAT rate), both half-up;
 * - order totals are the exact sums of the line values, so lines always add up to the total
 *   (the DB re-checks this arithmetic with CHECK constraints).
 */
export function priceOrder({ customer, lines, coupon = null }: PriceOrderInput): PricedOrder {
  const currency = customer.orderCurrency;
  const vatRateBp = vatRateFor(customer.deliveryCountry);

  if (coupon) {
    assertCouponEligible(coupon, {
      customerId: customer.id,
      lineCategories: lines.map((l) => l.product.category),
    });
  }
  const discountBp = coupon ? percentToBp(coupon.discountPercentage) : 0;

  const pricedLines = lines.map(({ product, quantity }): PricedLine => {
    const unitPriceMinor = assertPurchasable(product, currency);
    const lineSubtotalMinor = unitPriceMinor * quantity;
    const lineDiscountMinor =
      coupon && couponAppliesTo(coupon, product.category)
        ? applyRate(lineSubtotalMinor, discountBp)
        : 0;
    const lineVatMinor = applyRate(lineSubtotalMinor - lineDiscountMinor, vatRateBp);
    return {
      productId: product.id,
      productName: product.name,
      category: product.category,
      unitPriceMinor,
      quantity,
      lineSubtotalMinor,
      lineDiscountMinor,
      lineVatMinor,
      lineTotalMinor: lineSubtotalMinor - lineDiscountMinor + lineVatMinor,
    };
  });

  const sum = (pick: (l: PricedLine) => number) => pricedLines.reduce((acc, l) => acc + pick(l), 0);

  return {
    currency,
    deliveryCountry: customer.deliveryCountry,
    vatRateBp,
    coupon: coupon
      ? {
          id: coupon.id,
          code: coupon.code,
          percentage: coupon.discountPercentage,
          category: coupon.category,
        }
      : null,
    lines: pricedLines,
    subtotalMinor: sum((l) => l.lineSubtotalMinor),
    discountMinor: sum((l) => l.lineDiscountMinor),
    vatMinor: sum((l) => l.lineVatMinor),
    totalMinor: sum((l) => l.lineTotalMinor),
  };
}
