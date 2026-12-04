import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QUEUES } from '../infrastructure/queue/queues.js';
import { RefundsService } from '../modules/orders/application/refunds.service.js';
import { exhausted, isFinalAttempt } from './attempts.js';

/** Refund jobs against the simulated payment provider, retried with backoff. */
@Processor(QUEUES.refunds, { concurrency: 5 })
export class RefundsProcessor extends WorkerHost {
  private readonly logger = new Logger(RefundsProcessor.name);

  constructor(private readonly refunds: RefundsService) {
    super();
  }

  async process(job: Job<{ orderId: string; refundId: string }>) {
    return {
      outcome: await this.refunds.process(job.data.refundId, {
        isFinalAttempt: isFinalAttempt(job),
      }),
    };
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<{ refundId: string }> | undefined, error: Error) {
    if (!job || !exhausted(job)) return;
    try {
      await this.refunds.markFailed(job.data.refundId, error.message);
    } catch (markError) {
      // never let an event handler crash the worker (unhandled rejection)
      this.logger.error({ jobId: job.id, err: markError }, 'Could not mark refund failed');
    }
  }
}
