import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../infrastructure/queue/queues.js';
import { OutboxRelayService } from '../modules/outbox/outbox-relay.service.js';

/** Periodic tick that publishes committed outbox events to their queues. */
@Processor(QUEUES.outbox, { concurrency: 1 })
export class OutboxProcessor extends WorkerHost {
  constructor(private readonly relay: OutboxRelayService) {
    super();
  }

  async process(_job: Job): Promise<{ published: number }> {
    return { published: await this.relay.relayPending() };
  }
}
