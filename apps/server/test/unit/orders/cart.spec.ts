import {
  assertInStock,
  DomainError,
  MAX_QUANTITY_PER_LINE,
  mergeRequestedLines,
} from '../../../src/modules/orders/domain/index.js';
import { products } from './fixtures.js';

describe('mergeRequestedLines', () => {
  it('merges the same product requested twice, keeping first-seen order', () => {
    expect(
      mergeRequestedLines([
        { productId: 'a', quantity: 1 },
        { productId: 'b', quantity: 2 },
        { productId: 'a', quantity: 3 },
      ]),
    ).toEqual([
      { productId: 'a', quantity: 4 },
      { productId: 'b', quantity: 2 },
    ]);
  });

  it.each([0, -1, 1.5])('rejects quantity %s', (quantity) => {
    expect(() => mergeRequestedLines([{ productId: 'a', quantity }])).toThrow(
      expect.objectContaining({ code: 'invalid_quantity' }),
    );
  });

  it('applies the per-product limit after merging', () => {
    expect(() =>
      mergeRequestedLines([
        { productId: 'a', quantity: MAX_QUANTITY_PER_LINE },
        { productId: 'a', quantity: 1 },
      ]),
    ).toThrow(expect.objectContaining({ code: 'invalid_quantity' }));
  });
});

describe('assertInStock', () => {
  it('allows ordering a product with enough stock', () => {
    expect(() => assertInStock({ product: products.oakDesk, quantity: 12 })).not.toThrow();
  });

  it('allows the last unit', () => {
    expect(() => assertInStock({ product: products.monitor, quantity: 1 })).not.toThrow();
  });

  it('allows backorders when the product permits selling out of stock', () => {
    expect(() => assertInStock({ product: products.walnutBookshelf, quantity: 5 })).not.toThrow();
  });

  it('rejects an out-of-stock product without backorders', () => {
    expect(() => assertInStock({ product: products.sofa, quantity: 1 })).toThrow(
      expect.objectContaining({
        code: 'insufficient_stock',
        details: { productId: products.sofa.id, requested: 1, available: 0 },
      }),
    );
  });

  it('rejects more than the remaining stock', () => {
    let error: unknown;
    try {
      assertInStock({ product: products.monitor, quantity: 2 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: 'insufficient_stock',
      message: 'Only 1 of "27" 4K Monitor" left in stock',
      details: { requested: 2, available: 1 },
    });
  });
});
