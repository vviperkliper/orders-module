import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { JOBS, QUEUES, jobIds, withProducerTimeout } from '../../../infrastructure/queue/queues.js';
import type { OrderExpirationScheduler } from '../application/order-expiration.scheduler.js';

/** Small grace so the job never fires a hair before the deadline (the guard would no-op). */
export const EXPIRATION_GRACE_MS = 1_000;

@Injectable()
export class BullMqExpirationScheduler implements OrderExpirationScheduler {
  constructor(@InjectQueue(QUEUES.orderExpiration) private readonly queue: Queue) {}

  async scheduleExpiration(orderId: string, delayMs: number): Promise<void> {
    await withProducerTimeout(
      this.queue.add(
        JOBS.expireOrder,
        { orderId },
        {
          // Deterministic id: scheduling the same order twice is a no-op
          jobId: jobIds.expireOrder(orderId),
          delay: Math.max(0, delayMs) + EXPIRATION_GRACE_MS,
        },
      ),
    );
  }
}
