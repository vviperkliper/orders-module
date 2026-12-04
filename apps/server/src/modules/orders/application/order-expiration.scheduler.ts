/**
 * Port for scheduling the "expire if still unpaid" check of a new order.
 * Called after the create transaction commits. Implementations must be idempotent
 * per order, and a failure to schedule must never fail order creation: the periodic
 * sweeper re-finds any unpaid order past its expiry.
 */
export interface OrderExpirationScheduler {
  /** `delayMs` is measured on the database clock (expires_at − DB now), not the app clock. */
  scheduleExpiration(orderId: string, delayMs: number): Promise<void>;
}

export const ORDER_EXPIRATION_SCHEDULER = Symbol('ORDER_EXPIRATION_SCHEDULER');
