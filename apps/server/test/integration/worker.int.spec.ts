import { ORDER_EXPIRATION_SCHEDULER } from '../../src/modules/orders/application/order-expiration.scheduler.js';
import type { OrderExpirationScheduler } from '../../src/modules/orders/application/order-expiration.scheduler.js';
import { QUEUES, jobIds } from '../../src/infrastructure/queue/queues.js';
import { WorkerModule } from '../../src/worker.module.js';
import { createTestApp, type TestContext } from './test-app.js';

/**
 * End-to-end wiring through real Redis + BullMQ: the API produces jobs, the WorkerModule
 * (same code as the worker process) consumes them.
 */
let api: TestContext;
let worker: TestContext;

beforeAll(async () => {
  api = await createTestApp();
  await api.reset();
  worker = await createTestApp(WorkerModule);
});
afterAll(async () => {
  await worker.app.close(); // closes BullMQ workers gracefully
  await api.app.close();
});

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('condition not met in time');
}

describe('worker wiring', () => {
  it('registers the periodic jobs once in Redis', async () => {
    const sweep = await worker.queue(QUEUES.orderExpiration).getJobSchedulers();
    const relay = await worker.queue(QUEUES.outbox).getJobSchedulers();
    expect(sweep.map((s) => s.key)).toContain('sweep-expired');
    expect(relay.map((s) => s.key)).toContain('relay-outbox');
  });

  it('schedules a delayed expiration job on creation, and the worker expires the order with it', async () => {
    const order = await api.http
      .post('/api/orders')
      .send({ email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 2 }] })
      .expect(201);

    // The API scheduled exactly this job: deterministic id, due at the deadline (+1 s grace)
    const job = await api.queue(QUEUES.orderExpiration).getJob(jobIds.expireOrder(order.body.id));
    expect(job).toBeDefined();
    expect(await job!.getState()).toBe('delayed');
    expect(job!.delay).toBeGreaterThanOrEqual(600_000);
    expect(job!.delay).toBeLessThanOrEqual(602_000);

    // Re-scheduling the same order is de-duplicated (no second job)
    const scheduler = api.app.get<OrderExpirationScheduler>(ORDER_EXPIRATION_SCHEDULER);
    await scheduler.scheduleExpiration(order.body.id, 0);
    const delayed = await api.queue(QUEUES.orderExpiration).getDelayed();
    // (the queue also holds the sweeper's next tick)
    expect(delayed.filter((j) => j.name === 'expire-order')).toHaveLength(1);

    // Fast-forward: deadline passes, the delayed job becomes due now
    await api.makeOverdue(order.body.id);
    await job!.promote();

    await waitFor(async () => {
      const o = await api.prisma.order.findUniqueOrThrow({ where: { id: order.body.id } });
      return o.status === 'cancelled';
    });
    const mug = await api.prisma.product.findUniqueOrThrow({ where: { id: 'prd_ceramic_mug' } });
    expect(mug.inStock).toBe(100);
  });

  it('relays order.paid from the outbox automatically after a payment', async () => {
    const order = await api.http
      .post('/api/orders')
      .send({ email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 1 }] })
      .expect(201);
    await api.http
      .post(`/api/orders/${order.body.id}/payments`)
      .send({ outcome: 'success' })
      .expect(201);

    await waitFor(async () => {
      const e = await api.prisma.outboxEvent.findFirst({ where: { aggregateId: order.body.id } });
      return e?.processedAt != null;
    });
  });
});
