import { ORDER_STATUSES, type OrderStatus } from '@fena/shared';
import {
  availableActions,
  canApply,
  isTerminal,
  nextStatus,
  ORDER_EVENTS,
  paymentStatusFor,
  type OrderEvent,
} from '../../../src/modules/orders/domain/index.js';

/** The full expected table: every (status, event) pair, allowed → target, denied → null. */
const EXPECTED: Record<OrderStatus, Record<OrderEvent, OrderStatus | null>> = {
  pending_payment: {
    payment_succeeded: 'confirmed',
    payment_failed: 'pending_payment',
    expire: 'cancelled',
    request_refund: null,
    refund_succeeded: null,
    refund_failed: null,
  },
  confirmed: {
    payment_succeeded: null,
    payment_failed: null,
    expire: null,
    request_refund: 'refund_requested',
    refund_succeeded: null,
    refund_failed: null,
  },
  refund_requested: {
    payment_succeeded: null,
    payment_failed: null,
    expire: null,
    request_refund: null,
    refund_succeeded: 'refunded',
    refund_failed: 'refund_requested',
  },
  cancelled: {
    payment_succeeded: null,
    payment_failed: null,
    expire: null,
    request_refund: null,
    refund_succeeded: null,
    refund_failed: null,
  },
  refunded: {
    payment_succeeded: null,
    payment_failed: null,
    expire: null,
    request_refund: null,
    refund_succeeded: null,
    refund_failed: null,
  },
};

const pairs = ORDER_STATUSES.flatMap((status) =>
  ORDER_EVENTS.map((event) => [status, event, EXPECTED[status][event]] as const),
);

describe('order state machine', () => {
  it.each(pairs)('%s + %s → %s', (status, event, expected) => {
    expect(canApply(status, event)).toBe(expected !== null);
    if (expected === null) {
      expect(() => nextStatus(status, event)).toThrow(
        expect.objectContaining({ code: 'invalid_transition', details: { status, event } }),
      );
    } else {
      expect(nextStatus(status, event)).toBe(expected);
    }
  });

  it.each([
    ['pending_payment', 'pending'],
    ['confirmed', 'paid'],
    ['cancelled', 'expired'],
    ['refund_requested', 'refund_pending'],
    ['refunded', 'refunded'],
  ] as const)('payment status for %s is %s', (status, payment) => {
    expect(paymentStatusFor(status)).toBe(payment);
  });

  it('marks only cancelled and refunded as terminal', () => {
    expect(ORDER_STATUSES.filter(isTerminal)).toEqual(['cancelled', 'refunded']);
  });
});

describe('availableActions', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const future = new Date('2026-12-03T12:05:00Z');
  const past = new Date('2026-12-03T11:59:59Z');

  it.each([
    ['pending_payment', future, ['pay']],
    ['pending_payment', past, []], // expired by time, sweeper not run yet
    ['pending_payment', now, []], // expiry boundary is exclusive
    ['confirmed', past, ['request_refund']],
    ['refund_requested', past, []],
    ['cancelled', past, []],
    ['refunded', past, []],
  ] as const)('%s (expires %s) → %j', (status, expiresAt, expected) => {
    expect(availableActions({ status, expiresAt }, now)).toEqual(expected);
  });
});
