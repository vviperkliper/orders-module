import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { JOBS, QUEUES, jobIds, withProducerTimeout } from '../../infrastructure/queue/queues.js';
import { OUTBOX_EVENTS, type OutboxEventType } from './outbox.js';

const BATCH_SIZE = 100;

interface ClaimedEvent {
  id: string;
  type: string;
  payload: unknown;
}

/**
 * Publishes committed outbox events to their queues.
 *
 * - Rows are claimed with FOR UPDATE SKIP LOCKED: several worker instances can relay in
 *   parallel without picking the same event.
 * - Each job gets jobId `outbox-<eventId>`: if the process dies after `queue.add` but before
 *   `processed_at` is committed, the next run re-adds the same id and BullMQ ignores it.
 * - Delivery to consumers is therefore at-least-once; consumers are idempotent.
 */
@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly routes: Record<OutboxEventType, { queue: Queue; job: string }>;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.notifications) notifications: Queue,
    @InjectQueue(QUEUES.refunds) refunds: Queue,
  ) {
    this.routes = {
      [OUTBOX_EVENTS.orderPaid]: { queue: notifications, job: JOBS.orderConfirmation },
      [OUTBOX_EVENTS.refundRequested]: { queue: refunds, job: JOBS.processRefund },
      [OUTBOX_EVENTS.orderRefunded]: { queue: notifications, job: JOBS.refundConfirmation },
    };
  }

  /** Relays one batch; returns how many events were published. */
  async relayBatch(): Promise<number> {
    return this.prisma.$transaction(
      async (tx) => {
        const events = await tx.$queryRaw<ClaimedEvent[]>`
          SELECT id, type, payload
          FROM outbox_events
          WHERE processed_at IS NULL
          ORDER BY created_at
          LIMIT ${BATCH_SIZE}
          FOR UPDATE SKIP LOCKED`;

        const published: string[] = [];
        for (const event of events) {
          const route = this.routes[event.type as OutboxEventType];
          if (!route) {
            this.logger.error({ eventId: event.id, type: event.type }, 'No route for outbox event');
            continue;
          }
          try {
            await withProducerTimeout(
              route.queue.add(route.job, event.payload, { jobId: jobIds.outboxEvent(event.id) }),
            );
            published.push(event.id);
          } catch (error) {
            // Left unprocessed and retried on the next tick. Stop the batch: if Redis is down,
            // every other event would fail the same way while this transaction holds row locks.
            await tx.$executeRaw`
              UPDATE outbox_events
              SET attempts = attempts + 1, last_error = ${String(error)}
              WHERE id = ${event.id}::uuid`;
            this.logger.warn(
              { eventId: event.id, err: error },
              'Outbox publish failed; will retry',
            );
            break;
          }
        }

        if (published.length > 0) {
          await tx.$executeRaw`
            UPDATE outbox_events
            SET processed_at = now(), attempts = attempts + 1, last_error = NULL
            WHERE id = ANY(${published}::uuid[])`;
        }
        return published.length;
      },
      { timeout: 30_000 },
    );
  }

  /** Drains the backlog (bounded), e.g. after an outage. */
  async relayPending(maxBatches = 10): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.relayBatch();
      total += n;
      if (n < BATCH_SIZE) break;
    }
    return total;
  }
}
