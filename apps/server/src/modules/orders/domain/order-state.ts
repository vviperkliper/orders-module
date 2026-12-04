import type { CustomerOrderAction, OrderStatus, PaymentStatus } from '@fena/shared';
import { DomainError } from './errors.js';

/**
 * Order lifecycle as one transition table.
 *
 *   pending_payment ──payment_succeeded──▶ confirmed ──request_refund──▶ refund_requested ──refund_succeeded──▶ refunded
 *         │  ▲                                                               │  ▲
 *         │  └─payment_failed (retry until expiry)                           │  └─refund_failed (retried by the worker)
 *         └──expire──▶ cancelled
 *
 * The order status is the single source of truth; the payment status is derived from it,
 * so the two can never disagree (the DB enforces the same pairs with a CHECK constraint).
 */
export const ORDER_EVENTS = [
  'payment_succeeded',
  'payment_failed',
  'expire',
  'request_refund',
  'refund_succeeded',
  'refund_failed',
] as const;
export type OrderEvent = (typeof ORDER_EVENTS)[number];

const TRANSITIONS: Readonly<Record<OrderStatus, Partial<Record<OrderEvent, OrderStatus>>>> = {
  pending_payment: {
    payment_succeeded: 'confirmed',
    payment_failed: 'pending_payment',
    expire: 'cancelled',
  },
  confirmed: { request_refund: 'refund_requested' },
  refund_requested: { refund_succeeded: 'refunded', refund_failed: 'refund_requested' },
  cancelled: {},
  refunded: {},
};

const PAYMENT_STATUS: Readonly<Record<OrderStatus, PaymentStatus>> = {
  pending_payment: 'pending',
  confirmed: 'paid',
  cancelled: 'expired',
  refund_requested: 'refund_pending',
  refunded: 'refunded',
};

export function paymentStatusFor(status: OrderStatus): PaymentStatus {
  return PAYMENT_STATUS[status];
}

export function canApply(status: OrderStatus, event: OrderEvent): boolean {
  return TRANSITIONS[status][event] !== undefined;
}

export function nextStatus(status: OrderStatus, event: OrderEvent): OrderStatus {
  const next = TRANSITIONS[status][event];
  if (next === undefined) {
    throw new DomainError('invalid_transition', `Cannot ${event} an order that is ${status}`, {
      status,
      event,
    });
  }
  return next;
}

/** Customer actions and the event each one triggers. */
const ACTION_EVENT: Readonly<Record<CustomerOrderAction, OrderEvent>> = {
  pay: 'payment_succeeded',
  request_refund: 'request_refund',
};

/**
 * What the customer may do right now. Derived from the transition table, plus time:
 * an order past its expiry can't be paid even if the expiration job hasn't run yet.
 */
export function availableActions(
  order: { status: OrderStatus; expiresAt: Date },
  now: Date,
): CustomerOrderAction[] {
  return (Object.keys(ACTION_EVENT) as CustomerOrderAction[]).filter((action) => {
    if (!canApply(order.status, ACTION_EVENT[action])) return false;
    if (action === 'pay' && order.expiresAt.getTime() <= now.getTime()) return false;
    return true;
  });
}

export function isTerminal(status: OrderStatus): boolean {
  return Object.keys(TRANSITIONS[status]).length === 0;
}
