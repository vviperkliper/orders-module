import { mapException } from '../../src/common/http-exception.filter.js';
import { withTransactionRetry } from '../../src/infrastructure/prisma/db-errors.js';
import { createTestApp, type TestContext } from './test-app.js';

/**
 * Error mapping verified with errors produced by the real database through the
 * Prisma 7 pg driver adapter (raw SQL errors arrive as P2010 with a nested SQLSTATE).
 */
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.reset();
});
afterAll(async () => {
  await ctx.app.close();
});

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the query to fail');
}

describe('database error mapping', () => {
  it('maps a unique violation from raw SQL (23505) to 409 conflict', async () => {
    const error = await captureError(
      () => ctx.prisma.$executeRaw`
        INSERT INTO customers (id, name, email, delivery_country, order_currency)
        VALUES ('dup', 'Dup', 'alice@example.com', 'GB', 'GBP')`,
    );
    expect(mapException(error)).toMatchObject({ status: 409, body: { code: 'conflict' } });
  });

  it('keeps a CHECK violation (23514) a 500 without leaking internals: it means a bug', async () => {
    const error = await captureError(
      () => ctx.prisma.$executeRaw`UPDATE products SET in_stock = -1 WHERE id = 'prd_oak_desk'`,
    );
    const mapped = mapException(error);
    expect(mapped).toEqual({
      status: 500,
      body: { code: 'internal_error', message: 'Something went wrong' },
    });
  });

  it('maps a real deadlock (40P01) to 409 and retries it transparently', async () => {
    // Two transactions lock the same rows in opposite order → Postgres aborts one of them.
    const lockInOrder = (first: string, second: string) =>
      ctx.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE products SET updated_at = now() WHERE id = ${first}`;
        await tx.$executeRaw`SELECT pg_sleep(0.3)`;
        await tx.$executeRaw`UPDATE products SET updated_at = now() WHERE id = ${second}`;
      });

    const results = await Promise.allSettled([
      lockInOrder('prd_oak_desk', 'prd_arc_lamp'),
      lockInOrder('prd_arc_lamp', 'prd_oak_desk'),
    ]);
    const failure = results.find((r) => r.status === 'rejected');
    expect(failure).toBeDefined();
    expect(mapException((failure as PromiseRejectedResult).reason)).toMatchObject({
      status: 409,
      body: { code: 'concurrent_update' },
    });

    // Same race, wrapped in the retry helper: both transactions eventually commit.
    const retried = await Promise.allSettled([
      withTransactionRetry(() => lockInOrder('prd_oak_desk', 'prd_arc_lamp')),
      withTransactionRetry(() => lockInOrder('prd_arc_lamp', 'prd_oak_desk')),
    ]);
    expect(retried.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
  });
});
