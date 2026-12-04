import type { DomainErrorCode } from '../modules/orders/domain/errors.js';

/**
 * Application-level failures (lookups, request-level conflicts). Business-rule violations
 * stay `DomainError`s in the domain; both carry a stable `code` mapped to HTTP below.
 */
export type AppErrorCode =
  | 'validation_failed'
  | 'customer_not_found'
  | 'product_not_found'
  | 'coupon_not_found'
  | 'order_not_found'
  | 'not_found'
  | 'order_expired'
  | 'price_changed'
  | 'idempotency_key_reused'
  | 'concurrent_update'
  | 'conflict';

export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Single source of truth for code → HTTP status. Unknown codes are 500. */
export const HTTP_STATUS_BY_CODE: Readonly<Record<AppErrorCode | DomainErrorCode, number>> = {
  // 404: the thing referenced does not exist
  customer_not_found: 404,
  product_not_found: 404,
  coupon_not_found: 404,
  order_not_found: 404,
  not_found: 404,
  // 409: valid request, but the current state doesn't allow it (retry may succeed after a refresh)
  insufficient_stock: 409,
  invalid_transition: 409,
  order_expired: 409,
  price_changed: 409,
  concurrent_update: 409,
  conflict: 409,
  // 422: the request itself breaks a rule
  validation_failed: 422,
  invalid_quantity: 422,
  product_not_purchasable: 422,
  coupon_not_eligible: 422,
  idempotency_key_reused: 422,
};
