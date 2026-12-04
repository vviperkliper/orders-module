import type { TestContext } from './test-app.js';

/**
 * Temporary component failure from the brief: Redis is unreachable.
 * Order creation must still succeed quickly (expiration then relies on the sweeper),
 * and readiness must report Redis as down.
 */
let ctx: TestContext;

beforeAll(async () => {
  // Nothing listens on this port. Set before the app (and its config) is loaded.
  process.env.REDIS_URL = 'redis://127.0.0.1:6399';
  const { createTestApp } = await import('./test-app.js');
  ctx = await createTestApp();
  // DB reset without touching Redis (it is unreachable on purpose)
  await ctx.prisma.$executeRawUnsafe(
    'TRUNCATE orders, order_items, payment_attempts, idempotency_keys RESTART IDENTITY CASCADE',
  );
  await ctx.prisma.product.update({ where: { id: 'prd_ceramic_mug' }, data: { inStock: 100 } });
});
afterAll(async () => {
  await ctx.app.close();
});

describe('Redis unavailable', () => {
  it('still creates orders, quickly', async () => {
    const started = Date.now();
    await ctx.http
      .post('/api/orders')
      .send({ email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 1 }] })
      .expect(201);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('reports not ready, naming Redis', async () => {
    const res = await ctx.http.get('/api/health/ready').expect(503);
    expect(res.body).toMatchObject({
      code: 'not_ready',
      details: { checks: { database: 'up', redis: 'down' } },
    });
  });
});
