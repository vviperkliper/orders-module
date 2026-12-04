import type { DefaultJobOptions } from 'bullmq';

/**
 * Queue topology. The API process only produces jobs; the worker process consumes them.
 *
 * - order-expiration: `expire-order` delayed jobs (one per order) + the periodic `sweep-expired`
 * - outbox:           periodic `relay` that publishes committed outbox events to their queues
 * - notifications:    `order-confirmation` / `refund-confirmation` emails
 * - refunds:          `process-refund` against the (simulated) payment provider
 */
export const QUEUES = {
  orderExpiration: 'order-expiration',
  outbox: 'outbox',
  notifications: 'notifications',
  refunds: 'refunds',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOBS = {
  expireOrder: 'expire-order',
  sweepExpired: 'sweep-expired',
  relayOutbox: 'relay',
  orderConfirmation: 'order-confirmation',
  refundConfirmation: 'refund-confirmation',
  processRefund: 'process-refund',
} as const;

/** BullMQ forbids ':' in custom job ids. Ids are deterministic so re-adds are de-duplicated. */
export const jobIds = {
  expireOrder: (orderId: string) => `expire-${orderId}`,
  outboxEvent: (eventId: string) => `outbox-${eventId}`,
  /**
   * Manual retries need a NEW id: a failed job keeps its id (removeOnFail: 7 days), so
   * re-adding the original id would be silently ignored. Suffixing the attempt count makes
   * a double-click on "retry" a no-op while a later retry still goes through.
   */
  manualRetry: (kind: 'notify' | 'refund', id: string, attempts: number) =>
    `${kind}-${id}-r${attempts}`,
};

export const SCHEDULERS = {
  sweepExpired: { id: 'sweep-expired', everyMs: 30_000 },
  relayOutbox: { id: 'relay-outbox', everyMs: 2_000 },
} as const;

/**
 * Completed jobs are kept for 24 h: a deterministic jobId only de-duplicates while the
 * previous job still exists, so this is the window in which a re-add is a no-op.
 */
export const JOB_ATTEMPTS = 5;

export function defaultJobOptions(backoffMs: number): DefaultJobOptions {
  return {
    attempts: JOB_ATTEMPTS,
    backoff: { type: 'exponential', delay: backoffMs },
    removeOnComplete: { age: 24 * 3600, count: 10_000 },
    removeOnFail: { age: 7 * 24 * 3600 },
  };
}

/**
 * Producers must fail fast when Redis is unreachable: ioredis otherwise queues commands
 * offline indefinitely and `queue.add` never settles (verified: POST /orders hung > 15 s).
 * Every producer call goes through this; callers decide what a failure means (both current
 * callers fall back on the DB: the sweeper, or the outbox row staying unprocessed).
 */
export const PRODUCER_TIMEOUT_MS = 2_000;

export async function withProducerTimeout<T>(
  operation: Promise<T>,
  ms = PRODUCER_TIMEOUT_MS,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Queue operation timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
