import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { NotificationType } from '@fena/shared';
import type { Job } from 'bullmq';
import { JOBS, QUEUES } from '../infrastructure/queue/queues.js';
import { NotificationsService } from '../modules/notifications/notifications.service.js';
import { exhausted, isFinalAttempt } from './attempts.js';

const TYPE_BY_JOB: Record<string, NotificationType> = {
  [JOBS.orderConfirmation]: 'order_confirmation',
  [JOBS.refundConfirmation]: 'refund_confirmation',
};

/** Email jobs. Failures are rethrown so BullMQ retries them with exponential backoff. */
@Processor(QUEUES.notifications, { concurrency: 10 })
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(private readonly notifications: NotificationsService) {
    super();
  }

  async process(job: Job<{ orderId: string }>) {
    const type = TYPE_BY_JOB[job.name];
    if (!type) throw new Error(`Unknown job ${job.name}`);
    return {
      outcome: await this.notifications.deliver(type, job.data.orderId, {
        isFinalAttempt: isFinalAttempt(job),
      }),
    };
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<{ orderId: string }> | undefined, error: Error) {
    const type = job && TYPE_BY_JOB[job.name];
    if (!job || !type || !exhausted(job)) return;
    // Event handlers run outside BullMQ's error handling: a throw here would be an
    // unhandled rejection and crash the worker. Log instead; the item stays visible as pending.
    try {
      await this.notifications.markFailed(type, job.data.orderId, error.message);
    } catch (markError) {
      this.logger.error({ jobId: job.id, err: markError }, 'Could not mark notification failed');
    }
  }
}
