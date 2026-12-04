import type { Job } from 'bullmq';

/**
 * True while processing the last attempt BullMQ will make for this job
 * (`attemptsMade` counts previous failed attempts).
 */
export function isFinalAttempt(job: Job): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/** In the `failed` event: BullMQ will not retry this job again. */
export function exhausted(job: Job): boolean {
  return job.attemptsMade >= (job.opts.attempts ?? 1);
}
