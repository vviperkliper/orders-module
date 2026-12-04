import { Injectable, Logger } from '@nestjs/common';
import type { OrderDto } from '@fena/shared';
import { AppError } from '../../../common/errors.js';
import {
  claimIdempotencyKey,
  hashRequest,
  storeIdempotentResponse,
} from '../../../infrastructure/idempotency/idempotency.js';
import { withTransactionRetry } from '../../../infrastructure/prisma/db-errors.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import {
  FailureInjector,
  SimulatedFailureError,
} from '../../../infrastructure/simulation/failure-injector.js';
import { OUTBOX_EVENTS, recordOutboxEvent } from '../../outbox/outbox.js';
import { nextStatus } from '../domain/index.js';
import { OrdersService } from './orders.service.js';

const REFUND_SCOPE = 'orders.refund';

export type RefundOutcome = 'refunded' | 'already_refunded';

/**
 * Full refunds (partial refunds are out of scope).
 *
 * Request (API): one transaction flips confirmed → refund_requested, creates the refund
 * (UNIQUE order_id: one per order) and writes a `refund.requested` outbox event.
 * Processing (worker): calls the simulated payment provider with the refund id as its
 * idempotency key; on success one transaction marks the refund succeeded, the order
 * refunded, and writes `order.refunded` (→ refund confirmation email).
 * If every retry fails the refund is `failed` and the order stays `refund_requested`,
 * visible for a manual retry. Refunds don't restock or change customer counters.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly failures: FailureInjector,
  ) {}

  async request(
    orderId: string,
    idempotencyKey?: string,
  ): Promise<{ order: OrderDto; replayed: boolean }> {
    const scopedKey = idempotencyKey ? `${orderId}/${idempotencyKey}` : undefined;

    const replayed = await withTransactionRetry(() =>
      this.prisma.$transaction(async (tx) => {
        if (scopedKey) {
          const claim = await claimIdempotencyKey(tx, REFUND_SCOPE, scopedKey, hashRequest({}));
          if (claim.kind === 'replay') return true;
        }

        const rows = await tx.$queryRaw<{ total_minor: number; now: Date }[]>`
          UPDATE orders
          SET status = 'refund_requested', payment_status = 'refund_pending',
              refund_requested_at = now(), updated_at = now()
          WHERE id = ${orderId}::uuid AND status = 'confirmed'
          RETURNING total_minor, now() AS now`;
        const order = rows[0];
        if (!order) {
          const current = await tx.order.findUnique({
            where: { id: orderId },
            select: { status: true },
          });
          if (!current) throw new AppError('order_not_found', 'Order not found', { id: orderId });
          nextStatus(current.status, 'request_refund'); // throws invalid_transition (409)
        }

        const refund = await tx.refund.create({
          data: { orderId, amountMinor: order!.total_minor, createdAt: order!.now },
          select: { id: true },
        });
        await recordOutboxEvent(tx, {
          type: OUTBOX_EVENTS.refundRequested,
          aggregateId: orderId,
          payload: { orderId, refundId: refund.id },
          at: order!.now,
        });
        if (scopedKey) await storeIdempotentResponse(tx, REFUND_SCOPE, scopedKey, 202, {});
        return false;
      }),
    );

    return { order: await this.orders.get(orderId), replayed };
  }

  async process(
    refundId: string,
    { isFinalAttempt }: { isFinalAttempt: boolean },
  ): Promise<RefundOutcome> {
    const refund = await this.prisma.refund.findUniqueOrThrow({ where: { id: refundId } });
    if (refund.status === 'succeeded') return 'already_refunded';

    await this.prisma.$executeRaw`
      UPDATE refunds SET attempts = attempts + 1, status = 'pending' WHERE id = ${refundId}::uuid`;

    try {
      // Simulated payment-provider call. A real PSP would receive refund.id as its
      // idempotency key, so a retried call can never refund twice on the provider side.
      if (this.failures.shouldFail('refund')) throw new SimulatedFailureError('refund');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.$executeRaw`
        UPDATE refunds
        SET last_error = ${message},
            status = ${isFinalAttempt ? 'failed' : 'pending'}::"RefundStatus"
        WHERE id = ${refundId}::uuid AND status <> 'succeeded'`;
      this.logger.warn(
        { refundId, orderId: refund.orderId, isFinalAttempt, err: message },
        isFinalAttempt ? 'Refund failed permanently' : 'Refund failed, will retry',
      );
      throw error;
    }

    await withTransactionRetry(() =>
      this.prisma.$transaction(async (tx) => {
        const [clock] = await tx.$queryRaw<{ now: Date }[]>`
          UPDATE refunds SET status = 'succeeded', completed_at = now(), last_error = NULL
          WHERE id = ${refundId}::uuid AND status <> 'succeeded'
          RETURNING now() AS now`;
        if (!clock) return; // a concurrent run already completed it
        await tx.$executeRaw`
          UPDATE orders
          SET status = 'refunded', payment_status = 'refunded', refunded_at = now(), updated_at = now()
          WHERE id = ${refund.orderId}::uuid AND status = 'refund_requested'`;
        await recordOutboxEvent(tx, {
          type: OUTBOX_EVENTS.orderRefunded,
          aggregateId: refund.orderId,
          payload: { orderId: refund.orderId, refundId },
          at: clock.now,
        });
      }),
    );
    this.logger.log({ refundId, orderId: refund.orderId }, 'Refund processed');
    return 'refunded';
  }

  /** Backstop when the final attempt failed outside the provider call (see NotificationsService). */
  async markFailed(refundId: string, reason: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE refunds SET status = 'failed', last_error = ${reason}
      WHERE id = ${refundId}::uuid AND status <> 'succeeded'`;
  }
}
