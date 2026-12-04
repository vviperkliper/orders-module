import type { OrderDto } from '@fena/shared';
import { isSettling } from './OrderPage';

const base = {
  status: 'confirmed',
  refund: null,
  notifications: [{ type: 'order_confirmation', status: 'sent' }],
} as unknown as OrderDto;

const order = (patch: Partial<OrderDto>) => ({ ...base, ...patch }) as OrderDto;

describe('isSettling (when the order page keeps polling)', () => {
  it.each([
    ['awaiting payment', order({ status: 'pending_payment', notifications: [] }), true],
    ['paid, email not created yet', order({ notifications: [] }), true],
    [
      'paid, email pending',
      order({ notifications: [{ ...base.notifications[0]!, status: 'pending' }] }),
      true,
    ],
    ['paid, email sent', base, false],
    [
      'paid, email failed (needs ops, not polling)',
      order({ notifications: [{ ...base.notifications[0]!, status: 'failed' }] }),
      false,
    ],
    ['refund in progress', order({ status: 'refund_requested' }), true],
    ['refunded, confirmation not created yet', order({ status: 'refunded' }), true],
    ['cancelled (expired)', order({ status: 'cancelled', notifications: [] }), false],
  ])('%s → %s', (_case, o, expected) => {
    expect(isSettling(o)).toBe(expected);
  });
});
