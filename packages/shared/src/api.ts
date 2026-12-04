import { z } from 'zod';
import {
  COUPON_INELIGIBILITY_REASONS,
  CURRENCIES,
  CUSTOMER_ORDER_ACTIONS,
  DELIVERY_COUNTRIES,
  NOTIFICATION_STATUSES,
  NOTIFICATION_TYPES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  PRODUCT_CATEGORIES,
  REFUND_STATUSES,
} from './enums.js';
import { emailSchema } from './schemas.js';

/**
 * HTTP contracts shared by server (validation + OpenAPI) and web (types + client-side checks).
 * Money is always integer minor units; rates are basis points.
 */

const minor = z.number().int().nonnegative();
const category = z.enum(PRODUCT_CATEGORIES).nullable();
const isoDate = z.iso.datetime();

// ─── Requests ───────────────────────────────────────────────────────────────

export const MAX_ITEMS_PER_ORDER = 50;

export const orderItemInputSchema = z.object({
  productId: z.string().trim().min(1).max(100),
  quantity: z.number().int().min(1).max(100),
});

export const couponCodeSchema = z.string().trim().toUpperCase().min(1).max(50);

/** Used by both POST /orders/quote and POST /orders: one shape, one pricing path. */
export const orderRequestSchema = z.object({
  email: emailSchema,
  items: z.array(orderItemInputSchema).min(1).max(MAX_ITEMS_PER_ORDER),
  couponCode: couponCodeSchema.optional(),
  /**
   * The total the customer saw in the quote. If prices changed since, creation fails with
   * 409 price_changed instead of charging a different amount. Ignored by the quote endpoint.
   */
  expectedTotalMinor: z.number().int().nonnegative().optional(),
});
export type OrderRequest = z.infer<typeof orderRequestSchema>;

export const listOrdersQuerySchema = z.object({
  email: emailSchema,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.uuid().optional(),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

export const customerLookupQuerySchema = z.object({ email: emailSchema });

export const productsQuerySchema = z.object({ currency: z.enum(CURRENCIES).optional() });

export const idempotencyKeySchema = z.string().trim().min(8).max(100);
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

// ─── Responses ──────────────────────────────────────────────────────────────

export const errorResponseSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const STOCK_AVAILABILITY = ['in_stock', 'low_stock', 'backorder', 'out_of_stock'] as const;
export type StockAvailability = (typeof STOCK_AVAILABILITY)[number];

export const productSchema = z.object({
  id: z.string(),
  name: z.string(),
  shortDescription: z.string(),
  category,
  /** Units that can be ordered right now; null when backorders make the limit irrelevant. */
  availableQuantity: z.number().int().nonnegative().nullable(),
  availability: z.enum(STOCK_AVAILABILITY),
  prices: z.object({ GBP: minor.nullable(), EUR: minor.nullable() }),
});
export type ProductDto = z.infer<typeof productSchema>;

export const COUPON_STATUSES = ['available', 'expired', 'used', 'reserved'] as const;

export const customerSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  deliveryCountry: z.enum(DELIVERY_COUNTRIES),
  orderCurrency: z.enum(CURRENCIES),
  coupons: z.array(
    z.object({
      code: z.string(),
      discountPercentage: z.number().int(),
      category,
      status: z.enum(COUPON_STATUSES),
    }),
  ),
});
export type CustomerDto = z.infer<typeof customerSchema>;

export const orderLineSchema = z.object({
  productId: z.string(),
  productName: z.string(),
  category,
  unitPriceMinor: minor,
  quantity: z.number().int().positive(),
  lineSubtotalMinor: minor,
  lineDiscountMinor: minor,
  lineVatMinor: minor,
  lineTotalMinor: minor,
});
export type OrderLineDto = z.infer<typeof orderLineSchema>;

const pricingFields = {
  currency: z.enum(CURRENCIES),
  deliveryCountry: z.enum(DELIVERY_COUNTRIES),
  vatRateBp: z.number().int(),
  coupon: z.object({ code: z.string(), percentage: z.number().int(), category }).nullable(),
  lines: z.array(orderLineSchema),
  subtotalMinor: minor,
  discountMinor: minor,
  vatMinor: minor,
  totalMinor: minor,
};

export const couponOptionSchema = z.object({
  code: z.string(),
  discountPercentage: z.number().int(),
  category,
  eligible: z.boolean(),
  reason: z.enum(COUPON_INELIGIBILITY_REASONS).nullable(),
});
export type CouponOptionDto = z.infer<typeof couponOptionSchema>;

export const quoteSchema = z.object({
  ...pricingFields,
  /** The customer's coupons evaluated against this cart, so the UI can explain disabled ones. */
  couponOptions: z.array(couponOptionSchema),
});
export type QuoteDto = z.infer<typeof quoteSchema>;

export const paymentAttemptSchema = z.object({
  id: z.string(),
  outcome: z.enum(['succeeded', 'failed']),
  failureReason: z.string().nullable(),
  createdAt: isoDate,
});

export const refundSchema = z.object({
  id: z.uuid(),
  status: z.enum(REFUND_STATUSES),
  amountMinor: minor,
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  createdAt: isoDate,
  completedAt: isoDate.nullable(),
});
export type RefundDto = z.infer<typeof refundSchema>;

export const notificationSchema = z.object({
  id: z.uuid(),
  type: z.enum(NOTIFICATION_TYPES),
  recipient: z.string(),
  status: z.enum(NOTIFICATION_STATUSES),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  sentAt: isoDate.nullable(),
});
export type NotificationDto = z.infer<typeof notificationSchema>;

export const orderSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  customer: z.object({ name: z.string(), email: z.string() }),
  status: z.enum(ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  availableActions: z.array(z.enum(CUSTOMER_ORDER_ACTIONS)),
  ...pricingFields,
  paymentAttempts: z.array(paymentAttemptSchema),
  refund: refundSchema.nullable(),
  notifications: z.array(notificationSchema),
  createdAt: isoDate,
  expiresAt: isoDate,
  paidAt: isoDate.nullable(),
  expiredAt: isoDate.nullable(),
  refundRequestedAt: isoDate.nullable(),
  refundedAt: isoDate.nullable(),
  /** Database time when the response was built: clients count down against this, not their own clock. */
  serverTime: isoDate,
});
export type OrderDto = z.infer<typeof orderSchema>;

export const orderSummarySchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  currency: z.enum(CURRENCIES),
  totalMinor: minor,
  itemCount: z.number().int(),
  createdAt: isoDate,
  expiresAt: isoDate,
});
export type OrderSummaryDto = z.infer<typeof orderSummarySchema>;

export const orderListSchema = z.object({
  items: z.array(orderSummarySchema),
  nextCursor: z.uuid().nullable(),
});
export type OrderListDto = z.infer<typeof orderListSchema>;

export function formatOrderReference(number: number): string {
  return `ORD-${String(number).padStart(6, '0')}`;
}

// ─── Payments (simulated) ───────────────────────────────────────────────────

export const SIMULATED_PAYMENT_OUTCOMES = ['success', 'failure'] as const;
export const PAYMENT_FAILURE_REASONS = [
  'card_declined',
  'insufficient_funds',
  'expired_card',
] as const;

export const paymentRequestSchema = z.object({
  /** No real payment provider: the client chooses the outcome of the simulated attempt. */
  outcome: z.enum(SIMULATED_PAYMENT_OUTCOMES),
  failureReason: z.enum(PAYMENT_FAILURE_REASONS).optional(),
});
export type PaymentRequest = z.infer<typeof paymentRequestSchema>;

export const paymentResultSchema = z.object({
  attempt: paymentAttemptSchema,
  order: orderSchema,
});
export type PaymentResultDto = z.infer<typeof paymentResultSchema>;

// ─── Operations (back-office view of async work) ────────────────────────────

export const opsListQuerySchema = z.object({
  status: z.enum(['pending', 'sent', 'succeeded', 'failed']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type OpsListQuery = z.infer<typeof opsListQuerySchema>;

export const opsNotificationSchema = notificationSchema.extend({
  orderId: z.uuid(),
  orderReference: z.string(),
  updatedAt: isoDate,
});
export type OpsNotificationDto = z.infer<typeof opsNotificationSchema>;

export const opsRefundSchema = refundSchema.extend({
  orderId: z.uuid(),
  orderReference: z.string(),
  currency: z.enum(CURRENCIES),
});
export type OpsRefundDto = z.infer<typeof opsRefundSchema>;

export const opsOverviewSchema = z.object({
  notifications: z.array(opsNotificationSchema),
  refunds: z.array(opsRefundSchema),
  outbox: z.object({ pending: z.number().int(), oldestPendingAt: isoDate.nullable() }),
});
export type OpsOverviewDto = z.infer<typeof opsOverviewSchema>;
