import { createHash } from 'node:crypto';
import { AppError } from '../../common/errors.js';
import type { Prisma } from '../../generated/prisma/client.js';

export type IdempotencyClaim = { kind: 'new' } | { kind: 'replay'; status: number; body: unknown };

export function hashRequest(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

/**
 * Claims an Idempotency-Key inside the caller's transaction.
 *
 * The key row is inserted first, in the same transaction as the work it protects:
 * - a concurrent request with the same key blocks on the unique index until the first one
 *   finishes; if that one committed, this one replays its stored response; if it rolled back
 *   (e.g. out of stock), the key is free again and this request runs normally;
 * - the same key with a different body is a client bug → 422.
 * Failed requests are therefore never cached, and a successful one is replayed exactly.
 */
export async function claimIdempotencyKey(
  tx: Prisma.TransactionClient,
  scope: string,
  key: string,
  requestHash: string,
): Promise<IdempotencyClaim> {
  const inserted = await tx.$executeRaw`
    INSERT INTO idempotency_keys (scope, key, request_hash)
    VALUES (${scope}, ${key}, ${requestHash})
    ON CONFLICT (scope, key) DO NOTHING`;
  if (inserted === 1) return { kind: 'new' };

  const existing = await tx.idempotencyKey.findUniqueOrThrow({
    where: { scope_key: { scope, key } },
  });
  if (existing.requestHash !== requestHash) {
    throw new AppError(
      'idempotency_key_reused',
      'This Idempotency-Key was already used with a different request',
      { key },
    );
  }
  return { kind: 'replay', status: existing.responseStatus ?? 200, body: existing.responseBody };
}

export async function storeIdempotentResponse(
  tx: Prisma.TransactionClient,
  scope: string,
  key: string,
  status: number,
  body: unknown,
): Promise<void> {
  await tx.idempotencyKey.update({
    where: { scope_key: { scope, key } },
    data: { responseStatus: status, responseBody: body as Prisma.InputJsonValue },
  });
}
