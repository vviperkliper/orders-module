import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QUEUES } from './queues.js';

/**
 * Readiness check for Redis through BullMQ's own connection. Uses a public, read-only queue
 * call (one round-trip) rather than reaching into the backend's raw client.
 */
@Injectable()
export class RedisHealth {
  constructor(@InjectQueue(QUEUES.orderExpiration) private readonly queue: Queue) {}

  async ping(): Promise<void> {
    await this.queue.getJobCounts('waiting');
  }
}
