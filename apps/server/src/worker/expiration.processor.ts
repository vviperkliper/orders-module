import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { JOBS, QUEUES } from '../infrastructure/queue/queues.js';
import { OrderExpirationService } from '../modules/orders/application/order-expiration.service.js';

/** Handles both the per-order delayed job and the periodic sweep. */
@Processor(QUEUES.orderExpiration, { concurrency: 5 })
export class ExpirationProcessor extends WorkerHost {
  private readonly logger = new Logger(ExpirationProcessor.name);

  constructor(private readonly expiration: OrderExpirationService) {
    super();
  }

  async process(job: Job<{ orderId?: string }>): Promise<unknown> {
    switch (job.name) {
      case JOBS.expireOrder: {
        const orderId = job.data.orderId!;
        const expired = await this.expiration.expire(orderId);
        // false is normal: the order was paid (or already expired) before the deadline
        this.logger.log({ orderId, expired }, 'Expiration job processed');
        return { expired };
      }
      case JOBS.sweepExpired:
        return { expired: await this.expiration.sweep() };
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
