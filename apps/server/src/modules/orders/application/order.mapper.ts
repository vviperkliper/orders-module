import {
  formatOrderReference,
  type NotificationType,
  type OrderDto,
  type OrderSummaryDto,
  type QuoteDto,
} from '@fena/shared';
import type { Prisma } from '../../../generated/prisma/client.js';
import { availableActions, paymentStatusFor, type PricedOrder } from '../domain/index.js';
import type { PreparedOrder } from './prepare-order.js';

export const orderDetailsInclude = {
  items: { orderBy: { productName: 'asc' } },
  paymentAttempts: { orderBy: { createdAt: 'asc' } },
  refund: true,
  notifications: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

export type OrderWithDetails = Prisma.OrderGetPayload<{ include: typeof orderDetailsInclude }>;

export function toQuoteDto({ priced, couponOptions }: PreparedOrder): QuoteDto {
  return { ...pricingOf(priced), couponOptions };
}

function pricingOf(p: PricedOrder) {
  return {
    currency: p.currency,
    deliveryCountry: p.deliveryCountry,
    vatRateBp: p.vatRateBp,
    coupon: p.coupon
      ? { code: p.coupon.code, percentage: p.coupon.percentage, category: p.coupon.category }
      : null,
    lines: p.lines.map((l) => ({ ...l })),
    subtotalMinor: p.subtotalMinor,
    discountMinor: p.discountMinor,
    vatMinor: p.vatMinor,
    totalMinor: p.totalMinor,
  };
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** `now` is database time, so `availableActions` and countdowns don't depend on any app clock. */
export function toOrderDto(o: OrderWithDetails, now: Date): OrderDto {
  return {
    id: o.id,
    reference: formatOrderReference(o.number),
    customer: { name: o.customerName, email: o.customerEmail },
    status: o.status,
    paymentStatus: paymentStatusFor(o.status),
    availableActions: availableActions(o, now),
    currency: o.currency,
    deliveryCountry: o.deliveryCountry,
    vatRateBp: o.vatRateBp,
    coupon:
      o.couponCode && o.couponPercentage !== null
        ? { code: o.couponCode, percentage: o.couponPercentage, category: o.couponCategory }
        : null,
    lines: o.items.map((i) => ({
      productId: i.productId,
      productName: i.productName,
      category: i.category,
      unitPriceMinor: i.unitPriceMinor,
      quantity: i.quantity,
      lineSubtotalMinor: i.lineSubtotalMinor,
      lineDiscountMinor: i.lineDiscountMinor,
      lineVatMinor: i.lineVatMinor,
      lineTotalMinor: i.lineTotalMinor,
    })),
    subtotalMinor: o.subtotalMinor,
    discountMinor: o.discountMinor,
    vatMinor: o.vatMinor,
    totalMinor: o.totalMinor,
    paymentAttempts: o.paymentAttempts.map((a) => ({
      id: a.id,
      outcome: a.outcome,
      failureReason: a.failureReason,
      createdAt: a.createdAt.toISOString(),
    })),
    refund: o.refund
      ? {
          id: o.refund.id,
          status: o.refund.status,
          amountMinor: o.refund.amountMinor,
          attempts: o.refund.attempts,
          lastError: o.refund.lastError,
          createdAt: o.refund.createdAt.toISOString(),
          completedAt: iso(o.refund.completedAt),
        }
      : null,
    notifications: o.notifications.map((n) => ({
      id: n.id,
      type: n.type as NotificationType,
      recipient: n.recipient,
      status: n.status,
      attempts: n.attempts,
      lastError: n.lastError,
      sentAt: iso(n.sentAt),
    })),
    createdAt: o.createdAt.toISOString(),
    expiresAt: o.expiresAt.toISOString(),
    paidAt: iso(o.paidAt),
    expiredAt: iso(o.expiredAt),
    refundRequestedAt: iso(o.refundRequestedAt),
    refundedAt: iso(o.refundedAt),
    serverTime: now.toISOString(),
  };
}

export function toOrderSummaryDto(
  o: Prisma.OrderGetPayload<{ include: { _count: { select: { items: true } } } }>,
): OrderSummaryDto {
  return {
    id: o.id,
    reference: formatOrderReference(o.number),
    status: o.status,
    paymentStatus: paymentStatusFor(o.status),
    currency: o.currency,
    totalMinor: o.totalMinor,
    itemCount: o._count.items,
    createdAt: o.createdAt.toISOString(),
    expiresAt: o.expiresAt.toISOString(),
  };
}
