import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import { withTransactionRetry } from '../../../infrastructure/prisma/db-errors.js';
import type { Db } from './prepare-order.js';

const SWEEP_BATCH_SIZE = 100;

/**
 * Expires unpaid orders. Used by both paths, so they can't drift apart:
 * - the per-order delayed job (normal path, fires right after the deadline);
 * - the periodic sweeper (safety net: Redis lost the job, worker was down, enqueue failed…).
 *
 * Idempotent and race-safe: the status change is a conditional UPDATE evaluated on the
 * database clock. Only the transaction that actually flips `pending_payment → cancelled`
 * releases stock and coupon, so a concurrent payment, a second job or a sweeper run all
 * become no-ops.
 */
@Injectable()
export class OrderExpirationService {
  private readonly logger = new Logger(OrderExpirationService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** @returns true if this call expired the order, false if it wasn't due / already settled. */
  async expire(orderId: string): Promise<boolean> {
    return withTransactionRetry(() =>
      this.prisma.$transaction((tx) => expireInTransaction(tx, orderId)),
    );
  }

  /**
   * Expires every overdue order, in batches. Rows are claimed with FOR UPDATE SKIP LOCKED,
   * so several worker instances can sweep at once without blocking each other.
   * A non-zero result means the delayed-job path missed orders: worth a metric / alert.
   */
  async sweep(): Promise<number> {
    let total = 0;
    for (;;) {
      const expired = await withTransactionRetry(() =>
        this.prisma.$transaction(async (tx) => {
          const due = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM orders
            WHERE status = 'pending_payment' AND expires_at <= now()
            ORDER BY expires_at
            LIMIT ${SWEEP_BATCH_SIZE}
            FOR UPDATE SKIP LOCKED`;
          let count = 0;
          for (const { id } of due) {
            if (await expireInTransaction(tx, id)) count++;
          }
          return { count, claimed: due.length };
        }),
      );
      total += expired.count;
      if (expired.claimed < SWEEP_BATCH_SIZE) break;
    }
    if (total > 0) {
      this.logger.warn({ expired: total }, 'Sweeper expired orders the delayed jobs had missed');
    }
    return total;
  }
}

/**
 * The single place where an order expires. Restores stock in product-id order (the same
 * lock order as order creation), releases a reserved-but-unused coupon, and counts the
 * order as abandoned for the customer.
 */
export async function expireInTransaction(tx: Db, orderId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ customer_id: string }[]>`
    UPDATE orders
    SET status = 'cancelled', payment_status = 'expired', expired_at = now(), updated_at = now()
    WHERE id = ${orderId}::uuid
      AND status = 'pending_payment'
      AND expires_at <= now()
    RETURNING customer_id`;
  const order = rows[0];
  if (!order) return false;

  const items = await tx.orderItem.findMany({
    where: { orderId },
    select: { productId: true, quantity: true },
    orderBy: { productId: 'asc' },
  });
  for (const item of items) {
    await tx.$executeRaw`
      UPDATE products SET in_stock = in_stock + ${item.quantity}, updated_at = now()
      WHERE id = ${item.productId}`;
  }

  await tx.$executeRaw`
    UPDATE discount_coupons SET reserved_by_order_id = NULL
    WHERE reserved_by_order_id = ${orderId}::uuid AND used_at IS NULL`;

  await tx.$executeRaw`
    UPDATE customers
    SET abandoned_orders_count = abandoned_orders_count + 1, updated_at = now()
    WHERE id = ${order.customer_id}`;

  return true;
}
