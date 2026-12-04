import { evaluateCoupon } from '../../../src/modules/orders/domain/index.js';
import { coupons } from './fixtures.js';

const alice = 'cus_alice';

describe('evaluateCoupon', () => {
  it.each([
    ['own, active, whole-order coupon', coupons.welcome10, alice, [null], { eligible: true }],
    [
      'category coupon with a matching line',
      coupons.furniture15,
      alice,
      ['furniture', null],
      { eligible: true },
    ],
    [
      'another customer’s coupon',
      coupons.electro20,
      alice,
      ['electronics'],
      { eligible: false, reason: 'not_owned' },
    ],
    [
      'expired coupon',
      coupons.blackFriday50,
      alice,
      [null],
      { eligible: false, reason: 'expired' },
    ],
    [
      'already used coupon',
      { ...coupons.welcome10, usedAt: new Date(), reservedByOrderId: 'ord_1' },
      alice,
      [null],
      { eligible: false, reason: 'used' },
    ],
    [
      'coupon held by another unpaid order',
      { ...coupons.welcome10, reservedByOrderId: 'ord_2' },
      alice,
      [null],
      { eligible: false, reason: 'reserved' },
    ],
    [
      'category coupon without matching lines',
      coupons.furniture15,
      alice,
      ['electronics', null],
      { eligible: false, reason: 'no_matching_lines' },
    ],
  ] as const)('%s', (_case, coupon, customerId, lineCategories, expected) => {
    expect(evaluateCoupon(coupon, { customerId, lineCategories })).toEqual(expected);
  });

  it('reports the most fundamental reason first (ownership before expiry)', () => {
    const othersExpired = { ...coupons.blackFriday50, customerId: 'cus_bob' };
    expect(evaluateCoupon(othersExpired, { customerId: alice, lineCategories: [null] })).toEqual({
      eligible: false,
      reason: 'not_owned',
    });
  });
});
