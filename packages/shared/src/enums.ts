/**
 * Domain enums shared by backend and frontend.
 * Declared as `as const` tuples so they can feed both TS types and Zod enums.
 */

export const DELIVERY_COUNTRIES = ['GB', 'IE'] as const;
export type DeliveryCountry = (typeof DELIVERY_COUNTRIES)[number];

export const CURRENCIES = ['GBP', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PRODUCT_CATEGORIES = ['furniture', 'electronics'] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const ORDER_STATUSES = [
  'pending_payment',
  'confirmed',
  'cancelled',
  'refund_requested',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'pending',
  'paid',
  'expired',
  'refund_pending',
  'refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Actions a customer can trigger on an order; the API returns the currently allowed subset. */
export const CUSTOMER_ORDER_ACTIONS = ['pay', 'request_refund'] as const;
export type CustomerOrderAction = (typeof CUSTOMER_ORDER_ACTIONS)[number];

/** Why a coupon cannot be applied: lets the UI explain a disabled coupon. */
export const COUPON_INELIGIBILITY_REASONS = [
  'not_owned',
  'expired',
  'used',
  'reserved',
  'no_matching_lines',
] as const;
export type CouponIneligibilityReason = (typeof COUPON_INELIGIBILITY_REASONS)[number];

export const NOTIFICATION_TYPES = ['order_confirmation', 'refund_confirmation'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_STATUSES = ['pending', 'sent', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
