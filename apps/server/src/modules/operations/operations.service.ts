import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import {
  formatOrderReference,
  type NotificationType,
  type OpsListQuery,
  type OpsNotificationDto,
  type OpsOverviewDto,
  type OpsRefundDto,
} from '@fena/shared';
import type { Queue } from 'bullmq';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { JOBS, QUEUES, jobIds, withProducerTimeout } from '../../infrastructure/queue/queues.js';
import { DomainError } from '../orders/domain/errors.js';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const NOTIFICATION_JOB: Record<NotificationType, string> = {
  order_confirmation: JOBS.orderConfirmation,
  refund_confirmation: JOBS.refundConfirmation,
};

/**
 * Back-office view of the asynchronous side of orders: emails and refunds that are pending
 * or failed, and the outbox backlog. Failed items can be retried manually.
 * Unauthenticated in this assessment (see DECISIONS: known limitations).
 */
@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.notifications) private readonly notificationsQueue: Queue,
    @InjectQueue(QUEUES.refunds) private readonly refundsQueue: Queue,
  ) {}

  async overview({ status, limit }: OpsListQuery): Promise<OpsOverviewDto> {
    const notificationStatus = status === 'succeeded' ? undefined : status;
    const refundStatus = status === 'sent' ? undefined : status;

    const [notifications, refunds, outbox] = await Promise.all([
      this.prisma.notification.findMany({
        where: notificationStatus ? { status: notificationStatus } : {},
        orderBy: { updatedAt: 'desc' },
        take: limit,
        include: { order: { select: { number: true } } },
      }),
      this.prisma.refund.findMany({
        where: refundStatus ? { status: refundStatus } : {},
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { order: { select: { number: true, currency: true } } },
      }),
      this.prisma.outboxEvent.aggregate({
        where: { processedAt: null },
        _count: { _all: true },
        _min: { createdAt: true },
      }),
    ]);

    return {
      notifications: notifications.map((n): OpsNotificationDto => ({
        id: n.id,
        orderId: n.orderId,
        orderReference: formatOrderReference(n.order.number),
        type: n.type as NotificationType,
        recipient: n.recipient,
        status: n.status,
        attempts: n.attempts,
        lastError: n.lastError,
        sentAt: iso(n.sentAt),
        updatedAt: n.updatedAt.toISOString(),
      })),
      refunds: refunds.map((r): OpsRefundDto => ({
        id: r.id,
        orderId: r.orderId,
        orderReference: formatOrderReference(r.order.number),
        currency: r.order.currency,
        status: r.status,
        amountMinor: r.amountMinor,
        attempts: r.attempts,
        lastError: r.lastError,
        createdAt: r.createdAt.toISOString(),
        completedAt: iso(r.completedAt),
      })),
      outbox: {
        pending: outbox._count._all,
        oldestPendingAt: iso(outbox._min.createdAt),
      },
    };
  }

  /**
   * Re-queues a permanently failed email. Order matters: claim `failed → pending` first
   * (conditional, so a concurrent retry gets 409), then enqueue; if enqueueing fails, put
   * it back to `failed` so it can't get stuck in `pending` with no job behind it.
   * The original job keeps its id while retained, so the retry uses a new attempt-suffixed id.
   */
  async retryNotification(id: string): Promise<void> {
    const n = await this.prisma.notification.findUnique({ where: { id } });
    if (!n) throw new AppError('not_found', 'Notification not found', { id });
    await this.claimForRetry(
      () =>
        this.prisma.notification.updateMany({
          where: { id, status: 'failed' },
          data: { status: 'pending' },
        }),
      n.status,
      'notification',
    );
    try {
      await withProducerTimeout(
        this.notificationsQueue.add(
          NOTIFICATION_JOB[n.type as NotificationType],
          { orderId: n.orderId },
          { jobId: jobIds.manualRetry('notify', n.id, n.attempts) },
        ),
      );
    } catch (error) {
      await this.prisma.notification.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'failed' },
      });
      throw error;
    }
  }

  /** Re-queues a refund whose retries were exhausted (same ordering rule as above). */
  async retryRefund(id: string): Promise<void> {
    const r = await this.prisma.refund.findUnique({ where: { id } });
    if (!r) throw new AppError('not_found', 'Refund not found', { id });
    await this.claimForRetry(
      () =>
        this.prisma.refund.updateMany({
          where: { id, status: 'failed' },
          data: { status: 'pending' },
        }),
      r.status,
      'refund',
    );
    try {
      await withProducerTimeout(
        this.refundsQueue.add(
          JOBS.processRefund,
          { orderId: r.orderId, refundId: r.id },
          { jobId: jobIds.manualRetry('refund', r.id, r.attempts) },
        ),
      );
    } catch (error) {
      await this.prisma.refund.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'failed' },
      });
      throw error;
    }
  }

  private async claimForRetry(
    claim: () => Promise<{ count: number }>,
    status: string,
    what: string,
  ): Promise<void> {
    if ((await claim()).count === 0) {
      throw new DomainError('invalid_transition', `Only a failed ${what} can be retried`, {
        status,
      });
    }
  }
}
