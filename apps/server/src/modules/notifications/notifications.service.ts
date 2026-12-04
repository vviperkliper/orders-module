import { Injectable, Logger } from '@nestjs/common';
import type { NotificationType } from '@fena/shared';
import { EmailSender } from '../../infrastructure/email/email-sender.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  FailureInjector,
  SimulatedFailureError,
} from '../../infrastructure/simulation/failure-injector.js';
import { renderEmail } from './templates.js';

export type DeliveryOutcome = 'sent' | 'already_sent';

/**
 * Sends order emails. Runs in the worker, triggered by outbox events, so a slow or failing
 * SMTP server can never delay or undo a payment.
 *
 * One `notifications` row per (order, type) is the de-duplication record:
 * - already `sent` → the job is a no-op (queue delivery is at-least-once);
 * - marked `sent` only after the SMTP server accepted the message. A crash between those two
 *   steps can still send twice; the stable Message-ID / X-Idempotency-Key makes that visible.
 * - every failure is recorded (attempts, last_error) and rethrown so BullMQ retries with
 *   backoff; on the final attempt the notification becomes `failed` for manual retry.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailSender,
    private readonly failures: FailureInjector,
  ) {}

  async deliver(
    type: NotificationType,
    orderId: string,
    { isFinalAttempt }: { isFinalAttempt: boolean },
  ): Promise<DeliveryOutcome> {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: { orderBy: { productName: 'asc' } } },
    });

    const notification = await this.prisma.notification.upsert({
      where: { orderId_type: { orderId, type } },
      create: { orderId, type, recipient: order.customerEmail },
      update: {},
    });
    if (notification.status === 'sent') return 'already_sent';

    await this.prisma.$executeRaw`
      UPDATE notifications SET attempts = attempts + 1, updated_at = now()
      WHERE id = ${notification.id}::uuid`;

    try {
      if (this.failures.shouldFail('email')) throw new SimulatedFailureError('email');
      await this.email.send({
        to: notification.recipient,
        idempotencyKey: notification.id,
        ...renderEmail(type, order),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.$executeRaw`
        UPDATE notifications
        SET last_error = ${message},
            status = ${isFinalAttempt ? 'failed' : 'pending'}::"NotificationStatus",
            updated_at = now()
        WHERE id = ${notification.id}::uuid AND status <> 'sent'`;
      this.logger.warn(
        { notificationId: notification.id, orderId, type, isFinalAttempt, err: message },
        isFinalAttempt ? 'Email delivery failed permanently' : 'Email delivery failed, will retry',
      );
      throw error;
    }

    await this.prisma.$executeRaw`
      UPDATE notifications
      SET status = 'sent', sent_at = now(), last_error = NULL, updated_at = now()
      WHERE id = ${notification.id}::uuid`;
    this.logger.log({ notificationId: notification.id, orderId, type }, 'Email sent');
    return 'sent';
  }

  /**
   * Backstop for the last attempt failing *outside* the send path (DB blip, stalled job,
   * worker killed): without it the notification would stay `pending` forever and never
   * reach the failed list. Creates the row if the failure happened before it existed.
   */
  async markFailed(type: NotificationType, orderId: string, reason: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO notifications (id, order_id, type, recipient, status, last_error, updated_at)
      SELECT gen_random_uuid(), o.id, ${type}, o.customer_email, 'failed', ${reason}, now()
      FROM orders o WHERE o.id = ${orderId}::uuid
      ON CONFLICT (order_id, type) DO UPDATE
        SET status = 'failed', last_error = EXCLUDED.last_error, updated_at = now()
        WHERE notifications.status <> 'sent'`;
  }
}
