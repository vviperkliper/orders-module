import {
  DomainError,
  priceOrder,
  type CartLine,
  type PricedOrder,
} from '../../../src/modules/orders/domain/index.js';
import { coupons, customers, products } from './fixtures.js';

const line = (product: CartLine['product'], quantity = 1): CartLine => ({ product, quantity });

/** Every priced order must add up exactly, line by line and in total. */
function expectConsistent(order: PricedOrder) {
  const sum = (k: 'lineSubtotalMinor' | 'lineDiscountMinor' | 'lineVatMinor' | 'lineTotalMinor') =>
    order.lines.reduce((acc, l) => acc + l[k], 0);
  for (const l of order.lines) {
    expect(l.lineSubtotalMinor).toBe(l.unitPriceMinor * l.quantity);
    expect(l.lineTotalMinor).toBe(l.lineSubtotalMinor - l.lineDiscountMinor + l.lineVatMinor);
  }
  expect(order.subtotalMinor).toBe(sum('lineSubtotalMinor'));
  expect(order.discountMinor).toBe(sum('lineDiscountMinor'));
  expect(order.vatMinor).toBe(sum('lineVatMinor'));
  expect(order.totalMinor).toBe(sum('lineTotalMinor'));
  expect(order.totalMinor).toBe(order.subtotalMinor - order.discountMinor + order.vatMinor);
}

describe('priceOrder', () => {
  it('GB customer, no coupon: GBP prices + 20 % VAT', () => {
    const order = priceOrder({ customer: customers.bob, lines: [line(products.ergoChair)] });

    expect(order).toMatchObject({
      currency: 'GBP',
      deliveryCountry: 'GB',
      vatRateBp: 2000,
      coupon: null,
      subtotalMinor: 18999,
      discountMinor: 0,
      vatMinor: 3800, // 3799.8
      totalMinor: 22799,
    });
    expectConsistent(order);
  });

  it('IE customer: EUR prices + 23 % VAT, rounding per line (2299 × 3)', () => {
    const order = priceOrder({ customer: customers.sean, lines: [line(products.usbCable, 3)] });

    expect(order).toMatchObject({ currency: 'EUR', vatRateBp: 2300 });
    expect(order.lines[0]).toMatchObject({
      unitPriceMinor: 2299,
      lineSubtotalMinor: 6897,
      lineVatMinor: 1586, // 1586.31
      lineTotalMinor: 8483,
    });
    expectConsistent(order);
  });

  it('category coupon on a mixed cart discounts only matching lines (FURNITURE15: desk + lamp)', () => {
    const order = priceOrder({
      customer: customers.alice,
      lines: [line(products.oakDesk), line(products.arcLamp)],
      coupon: coupons.furniture15,
    });

    const [desk, lamp] = order.lines;
    expect(desk).toMatchObject({
      lineSubtotalMinor: 24900,
      lineDiscountMinor: 3735,
      lineVatMinor: 4233, // 20 % of discounted net 21165
      lineTotalMinor: 25398,
    });
    expect(lamp).toMatchObject({
      lineSubtotalMinor: 7999,
      lineDiscountMinor: 0, // lamp has no category
      lineVatMinor: 1600, // 1599.8
      lineTotalMinor: 9599,
    });
    expect(order).toMatchObject({
      coupon: { code: 'FURNITURE15', percentage: 15, category: 'furniture' },
      subtotalMinor: 32899,
      discountMinor: 3735,
      vatMinor: 5833,
      totalMinor: 34997,
    });
    expectConsistent(order);
  });

  it('ELECTRO20 for an IE customer: VAT computed on the discounted net', () => {
    const order = priceOrder({
      customer: customers.sean,
      lines: [line(products.usbCable, 3), line(products.woolRugEu)],
      coupon: coupons.electro20,
    });

    expect(order.lines[0]).toMatchObject({
      lineSubtotalMinor: 6897,
      lineDiscountMinor: 1379, // 1379.4
      lineVatMinor: 1269, // 23 % of 5518 = 1269.14
      lineTotalMinor: 6787,
    });
    expect(order.lines[1]).toMatchObject({ lineDiscountMinor: 0, lineVatMinor: 2967 });
    expect(order.totalMinor).toBe(22654);
    expectConsistent(order);
  });

  it('GB delivery with EUR currency: prices from currency, VAT from delivery country (LOYAL5)', () => {
    const order = priceOrder({
      customer: customers.eva,
      lines: [line(products.mug, 2)],
      coupon: coupons.loyal5,
    });

    expect(order).toMatchObject({ currency: 'EUR', deliveryCountry: 'GB', vatRateBp: 2000 });
    expect(order.lines[0]).toMatchObject({
      unitPriceMinor: 1199,
      lineSubtotalMinor: 2398,
      lineDiscountMinor: 120, // 119.9
      lineVatMinor: 456, // 20 % of 2278 = 455.6
      lineTotalMinor: 2734,
    });
    expectConsistent(order);
  });

  it('100 % coupon produces a zero-total order (still a valid order)', () => {
    const order = priceOrder({
      customer: customers.max,
      lines: [line(products.oakDesk)],
      coupon: coupons.staff100,
    });

    expect(order).toMatchObject({
      subtotalMinor: 24900,
      discountMinor: 24900,
      vatMinor: 0,
      totalMinor: 0,
    });
    expectConsistent(order);
  });

  it.each([
    ['EUR customer, GBP-only product', customers.sean, products.kettleUk, 'EUR'],
    ['GBP customer, EUR-only product', customers.alice, products.woolRugEu, 'GBP'],
  ])('%s → product_not_purchasable', (_case, customer, product, currency) => {
    const error = catchDomainError(() => priceOrder({ customer, lines: [line(product)] }));
    expect(error).toMatchObject({
      code: 'product_not_purchasable',
      details: { productId: product.id, currency },
    });
  });

  it.each([
    [
      'someone else’s coupon',
      customers.alice,
      coupons.electro20,
      [products.headphones],
      'not_owned',
    ],
    ['expired coupon', customers.alice, coupons.blackFriday50, [products.oakDesk], 'expired'],
    [
      'category coupon without matching lines',
      customers.alice,
      coupons.furniture15,
      [products.arcLamp],
      'no_matching_lines',
    ],
  ])('rejects %s with reason %s', (_case, customer, coupon, cart, reason) => {
    const error = catchDomainError(() =>
      priceOrder({ customer, lines: cart.map((p) => line(p)), coupon }),
    );
    expect(error).toMatchObject({ code: 'coupon_not_eligible', details: { reason } });
  });

  it('lines always add up to the totals across many carts (invariant)', () => {
    const catalogue = Object.values(products).filter((p) => p.priceGbpMinor !== null);
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const picked = new Map<string, CartLine>();
      for (let j = 0, n = 1 + rand(4); j < n; j++) {
        const product = catalogue[rand(catalogue.length)]!;
        picked.set(product.id, line(product, 1 + rand(5)));
      }
      const lines = [...picked.values()];
      const hasFurniture = lines.some((l) => l.product.category === 'furniture');
      const coupon = [null, coupons.welcome10, hasFurniture ? coupons.furniture15 : null][rand(3)];
      expectConsistent(priceOrder({ customer: customers.alice, lines, coupon }));
    }
  });
});

function catchDomainError(fn: () => unknown): DomainError {
  try {
    fn();
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('Expected a DomainError');
}
