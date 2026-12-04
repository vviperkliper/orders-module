import { QUEUES, jobIds } from '../../src/infrastructure/queue/queues.js';
import { OutboxRelayService } from '../../src/modules/outbox/outbox-relay.service.js';
import { createTestApp, type TestContext } from './test-app.js';

let ctx: TestContext;
let relay: OutboxRelayService;

beforeAll(async () => {
  ctx = await createTestApp();
  // The relay normally runs in the worker; constructed directly here to drive it step by step.
  relay = new OutboxRelayService(
    ctx.prisma,
    ctx.queue(QUEUES.notifications),
    ctx.queue(QUEUES.refunds),
  );
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await ctx.reset();
});

async function paidOrder(): Promise<string> {
  const order = await ctx.http
    .post('/api/orders')
    .send({ email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 1 }] })
    .expect(201);
  await ctx.http
    .post(`/api/orders/${order.body.id}/payments`)
    .send({ outcome: 'success' })
    .expect(201);
  return order.body.id;
}

describe('outbox relay', () => {
  it('publishes order.paid to the notifications queue with a deterministic job id', async () => {
    const orderId = await paidOrder();
    const event = await ctx.prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: orderId },
    });

    expect(await relay.relayPending()).toBe(1);

    const job = await ctx.queue(QUEUES.notifications).getJob(jobIds.outboxEvent(event.id));
    expect(job).toMatchObject({ name: 'order-confirmation', data: { orderId } });
    const after = await ctx.prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(after.processedAt).not.toBeNull();
    expect(await relay.relayPending()).toBe(0); // nothing left
  });

  it('does not duplicate the job if the relay crashed after publishing but before marking', async () => {
    const orderId = await paidOrder();
    await relay.relayPending();
    // Simulate the crash window: the job exists in Redis but processed_at was never committed
    await ctx.prisma.outboxEvent.updateMany({
      where: { aggregateId: orderId },
      data: { processedAt: null },
    });

    expect(await relay.relayPending()).toBe(1); // re-published…
    const counts = await ctx.queue(QUEUES.notifications).getJobCounts('waiting', 'delayed');
    expect((counts.waiting ?? 0) + (counts.delayed ?? 0)).toBe(1); // …but BullMQ kept a single job
  });

  it('lets two concurrent relays publish each event once (SKIP LOCKED)', async () => {
    for (let i = 0; i < 4; i++) await paidOrder();
    const [a, b] = await Promise.all([relay.relayPending(), relay.relayPending()]);
    expect(a + b).toBe(4);
    expect(await ctx.prisma.outboxEvent.count({ where: { processedAt: null } })).toBe(0);
  });
});
