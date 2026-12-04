import { Prisma } from '../../generated/prisma/client.js';

/**
 * Prisma 7 with the pg driver adapter reports SQL errors from raw queries as P2010, with the
 * Postgres SQLSTATE nested in `meta.driverAdapterError.cause.originalCode` (verified against
 * the running DB). ORM calls may also use P2002 / P2034. This reads the SQLSTATE either way.
 */
export function sqlStateOf(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  if (error.code === 'P2002') return '23505';
  if (error.code === 'P2034') return '40001';
  const meta = error.meta as
    { driverAdapterError?: { cause?: { originalCode?: string } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalCode;
}

export const SQLSTATE = {
  uniqueViolation: '23505',
  checkViolation: '23514',
  serializationFailure: '40001',
  deadlockDetected: '40P01',
} as const;

export function isRetryableTransactionError(error: unknown): boolean {
  const state = sqlStateOf(error);
  return state === SQLSTATE.serializationFailure || state === SQLSTATE.deadlockDetected;
}

/**
 * Re-runs a whole transaction when Postgres aborted it for a transient concurrency reason
 * (serialization failure / deadlock). Business errors are never retried.
 */
export async function withTransactionRetry<T>(
  run: () => Promise<T>,
  { attempts = 3, baseDelayMs = 20 } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isRetryableTransactionError(error)) throw error;
      await new Promise((r) => setTimeout(r, baseDelayMs * attempt + Math.random() * baseDelayMs));
    }
  }
}
