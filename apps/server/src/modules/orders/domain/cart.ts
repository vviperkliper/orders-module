import type { Currency } from '@fena/shared';
import { DomainError } from './errors.js';
import type { CartLine, ProductForPricing, RequestedLine } from './types.js';

export const MAX_QUANTITY_PER_LINE = 100;

/**
 * The same product requested twice becomes one line with the summed quantity
 * (one order_items row per product is also enforced by a UNIQUE constraint).
 * Order of first appearance is preserved.
 */
export function mergeRequestedLines(lines: readonly RequestedLine[]): RequestedLine[] {
  const merged = new Map<string, number>();
  for (const { productId, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new DomainError('invalid_quantity', 'Quantity must be a positive integer', {
        productId,
        quantity,
      });
    }
    merged.set(productId, (merged.get(productId) ?? 0) + quantity);
  }
  return [...merged].map(([productId, quantity]) => {
    if (quantity > MAX_QUANTITY_PER_LINE) {
      throw new DomainError(
        'invalid_quantity',
        `At most ${MAX_QUANTITY_PER_LINE} units per product`,
        { productId, quantity, max: MAX_QUANTITY_PER_LINE },
      );
    }
    return { productId, quantity };
  });
}

/** Net unit price in the order currency, or null when the product isn't sold in it. */
export function unitPriceIn(product: ProductForPricing, currency: Currency): number | null {
  return currency === 'GBP' ? product.priceGbpMinor : product.priceEurMinor;
}

export function assertPurchasable(product: ProductForPricing, currency: Currency): number {
  const price = unitPriceIn(product, currency);
  if (price === null) {
    throw new DomainError(
      'product_not_purchasable',
      `"${product.name}" is not sold in ${currency}`,
      { productId: product.id, currency },
    );
  }
  return price;
}

/**
 * Early, user-friendly stock check. It is advisory only: the authoritative check is the
 * conditional stock decrement inside the create-order transaction (races are decided there).
 */
export function assertInStock({ product, quantity }: CartLine): void {
  if (product.allowSellingWhenOutOfStock) return;
  if (product.inStock < quantity) {
    throw new DomainError(
      'insufficient_stock',
      product.inStock <= 0
        ? `"${product.name}" is out of stock`
        : `Only ${product.inStock} of "${product.name}" left in stock`,
      { productId: product.id, requested: quantity, available: Math.max(product.inStock, 0) },
    );
  }
}
