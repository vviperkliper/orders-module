import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { JOBS, QUEUES, SCHEDULERS } from '../infrastructure/queue/queues.js';

/**
 * Registers the periodic jobs when a worker starts. `upsertJobScheduler` is idempotent and
 * stored in Redis, so N worker instances still produce one tick per interval, not N.
 */
@Injectable()
export class JobSchedulers implements OnApplicationBootstrap {
  private readonly logger = new Logger(JobSchedulers.name);

  constructor(
    @InjectQueue(QUEUES.orderExpiration) private readonly expirationQueue: Queue,
    @InjectQueue(QUEUES.outbox) private readonly outboxQueue: Queue,
  ) {}

  async onApplicationBootstrap() {
    await this.expirationQueue.upsertJobScheduler(
      SCHEDULERS.sweepExpired.id,
      { every: SCHEDULERS.sweepExpired.everyMs },
      // A failed sweep isn't retried: the next tick (30 s later) is the retry
      { name: JOBS.sweepExpired, opts: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    await this.outboxQueue.upsertJobScheduler(
      SCHEDULERS.relayOutbox.id,
      { every: SCHEDULERS.relayOutbox.everyMs },
      { name: JOBS.relayOutbox, opts: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    this.logger.log('Job schedulers registered (expiration sweep, outbox relay)');
  }
}
