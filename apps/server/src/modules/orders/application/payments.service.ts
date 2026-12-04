import { Injectable } from '@nestjs/common';
import type { OrderDto, PaymentRequest, PaymentResultDto } from '@fena/shared';
import { AppError } from '../../../common/errors.js';
import {
  claimIdempotencyKey,
  hashRequest,
  storeIdempotentResponse,
} from '../../../infrastructure/idempotency/idempotency.js';
import { withTransactionRetry } from '../../../infrastructure/prisma/db-errors.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import { OUTBOX_EVENTS, recordOutboxEvent } from '../../outbox/outbox.js';
import { DomainError, nextStatus } from '../domain/index.js';
import { orderDetailsInclude, toOrderDto } from './order.mapper.js';
import type { Db } from './prepare-order.js';

const PAY_SCOPE = 'orders.pay';

export interface PaymentResult {
  result: PaymentResultDto;
  replayed: boolean;
}

/**
 * Simulated payments. No provider is called: the request says whether the attempt succeeds.
 *
 * A successful payment is one transaction: the order flips to confirmed/paid only if it is
 * still pending AND not past its deadline (on the DB clock), and in the same transaction the
 * coupon is consumed, the customer's completed count goes up, the attempt is recorded and an
 * `order.paid` outbox event is written. Email is sent later from that event, so it can never
 * delay or undo the payment.
 */
@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async pay(
    orderId: string,
    request: PaymentRequest,
    idempotencyKey?: string,
  ): Promise<PaymentResult> {
    const scopedKey = idempotencyKey ? `${orderId}/${idempotencyKey}` : undefined;
    const requestHash = hashRequest(request);

    const { attemptId, replayed } = await withTransactionRetry(() =>
      this.prisma.$transaction(async (tx) => {
        if (scopedKey) {
          const claim = await claimIdempotencyKey(tx, PAY_SCOPE, scopedKey, requestHash);
          if (claim.kind === 'replay') {
            return { attemptId: (claim.body as { attemptId: string }).attemptId, replayed: true };
          }
        }

        const [{ now }] = (await tx.$queryRaw<{ now: Date }[]>`SELECT now() AS now`) as [
          { now: Date },
        ];
        const attemptId =
          request.outcome === 'success'
            ? await this.succeed(tx, orderId, now)
            : await this.fail(tx, orderId, request.failureReason ?? 'card_declined', now);

        if (scopedKey) await storeIdempotentResponse(tx, PAY_SCOPE, scopedKey, 201, { attemptId });
        return { attemptId, replayed: false };
      }),
    );

    // Response always reflects the order's current state (also on replay)
    const [order, attempt] = await Promise.all([
      this.loadOrder(orderId),
      this.prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } }),
    ]);
    return {
      replayed,
      result: {
        order,
        attempt: {
          id: attempt.id,
          outcome: attempt.outcome,
          failureReason: attempt.failureReason,
          createdAt: attempt.createdAt.toISOString(),
        },
      },
    };
  }

  private async succeed(tx: Db, orderId: string, now: Date): Promise<string> {
    const paid = await tx.$queryRaw<{ customer_id: string }[]>`
      UPDATE orders
      SET status = 'confirmed', payment_status = 'paid', paid_at = now(), updated_at = now()
      WHERE id = ${orderId}::uuid
        AND status = 'pending_payment'
        AND expires_at > now()
      RETURNING customer_id`;
    const order = paid[0];
    if (!order) await this.throwNotPayable(tx, orderId);

    await tx.$executeRaw`
      UPDATE discount_coupons SET used_at = now()
      WHERE reserved_by_order_id = ${orderId}::uuid AND used_at IS NULL`;
    await tx.$executeRaw`
      UPDATE customers
      SET completed_orders_count = completed_orders_count + 1, updated_at = now()
      WHERE id = ${order!.customer_id}`;

    const attempt = await tx.paymentAttempt.create({
      data: { orderId, outcome: 'succeeded', createdAt: now },
      select: { id: true },
    });
    await recordOutboxEvent(tx, {
      type: OUTBOX_EVENTS.orderPaid,
      aggregateId: orderId,
      payload: { orderId },
      at: now,
    });
    return attempt.id;
  }

  /** A declined attempt is recorded only while the order could still be paid. */
  private async fail(tx: Db, orderId: string, reason: string, now: Date): Promise<string> {
    // Row lock serialises this with a concurrent successful payment or expiration
    const payable = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM orders
      WHERE id = ${orderId}::uuid AND status = 'pending_payment' AND expires_at > now()
      FOR UPDATE`;
    if (payable.length === 0) await this.throwNotPayable(tx, orderId);

    const attempt = await tx.paymentAttempt.create({
      data: { orderId, outcome: 'failed', failureReason: reason, createdAt: now },
      select: { id: true },
    });
    return attempt.id;
  }

  /** Explains why the guarded update matched nothing. */
  private async throwNotPayable(tx: Db, orderId: string): Promise<never> {
    const [order] = await tx.$queryRaw<{ status: string; overdue: boolean }[]>`
      SELECT status, expires_at <= now() AS overdue FROM orders WHERE id = ${orderId}::uuid`;
    if (!order) throw new AppError('order_not_found', 'Order not found', { id: orderId });
    if (order.status === 'pending_payment' && order.overdue) {
      throw new AppError('order_expired', 'The payment window for this order has closed', {
        id: orderId,
      });
    }
    // Delegate the message to the state machine (e.g. "Cannot payment_succeeded … confirmed")
    nextStatus(order.status as Parameters<typeof nextStatus>[0], 'payment_succeeded');
    throw new DomainError('invalid_transition', 'Order cannot be paid', { status: order.status });
  }

  private async loadOrder(orderId: string): Promise<OrderDto> {
    const [order, [clock]] = await Promise.all([
      this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderDetailsInclude }),
      this.prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`,
    ]);
    return toOrderDto(order, clock!.now);
  }
}
