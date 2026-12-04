import type { OrderDto, OpsOverviewDto } from '@fena/shared';
import { FailureInjector } from '../../src/infrastructure/simulation/failure-injector.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import { RefundsService } from '../../src/modules/orders/application/refunds.service.js';
import { WorkerModule } from '../../src/worker.module.js';
import { messageText, messagesWithId } from './mailpit.js';
import { createTestApp, type TestContext } from './test-app.js';
import { waitFor } from './wait-for.js';

/**
 * End to end through the real worker: outbox relay → BullMQ → email over SMTP to Mailpit,
 * and refunds against the simulated provider. Failures are switched on deterministically.
 */
const failing = { email: false, refund: false };
const injector = { shouldFail: (dep: 'email' | 'refund') => failing[dep] };

let api: TestContext;
let worker: TestContext;

beforeAll(async () => {
  api = await createTestApp();
  await api.reset();
  worker = await createTestApp(WorkerModule, (b) =>
    b.overrideProvider(FailureInjector).useValue(injector),
  );
});
afterAll(async () => {
  await worker.app.close();
  await api.app.close();
});
beforeEach(() => {
  failing.email = false;
  failing.refund = false;
});

async function paidOrder(): Promise<OrderDto> {
  const order = await api.http
    .post('/api/orders')
    .send({
      email: 'alice@example.com',
      items: [
        { productId: 'prd_oak_desk', quantity: 1 },
        { productId: 'prd_arc_lamp', quantity: 2 },
      ],
    })
    .expect(201);
  await api.http
    .post(`/api/orders/${order.body.id}/payments`)
    .send({ outcome: 'success' })
    .expect(201);
  return order.body;
}

const getOrder = async (id: string): Promise<OrderDto> =>
  (await api.http.get(`/api/orders/${id}`).expect(200)).body;

const notification = async (orderId: string, type = 'order_confirmation') =>
  api.prisma.notification.findUnique({ where: { orderId_type: { orderId, type } } });

describe('order confirmation email', () => {
  it('is delivered once over SMTP after payment, built from the order snapshot', async () => {
    const order = await paidOrder();
    await waitFor(async () => (await notification(order.id))?.status === 'sent');

    const n = (await notification(order.id))!;
    expect(n).toMatchObject({ attempts: 1, recipient: 'alice@example.com', lastError: null });

    const inbox = await messagesWithId(`${n.id}@fena.local`);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.Subject).toBe(`Order confirmation ${order.reference}`);
    const text = await messageText(inbox[0]!.ID);
    expect(text).toContain('Oak Writing Desk × 1');
    expect(text).toContain('Arc Floor Lamp × 2');
    expect(text).toContain('Total paid: £490.78');

    // shown on the order
    expect((await getOrder(order.id)).notifications).toEqual([
      expect.objectContaining({ type: 'order_confirmation', status: 'sent', attempts: 1 }),
    ]);

    // a duplicate job (at-least-once delivery) does not send it again
    const service = worker.app.get(NotificationsService);
    expect(await service.deliver('order_confirmation', order.id, { isFinalAttempt: false })).toBe(
      'already_sent',
    );
    expect(await messagesWithId(`${n.id}@fena.local`)).toHaveLength(1);
  });

  it('retries failures, marks the email failed after the last attempt, never touches the order', async () => {
    failing.email = true;
    const order = await paidOrder();

    await waitFor(async () => (await notification(order.id))?.status === 'failed');
    const n = (await notification(order.id))!;
    expect(n.attempts).toBe(5);
    expect(n.lastError).toMatch(/Simulated email failure/);
    expect(await messagesWithId(`${n.id}@fena.local`)).toHaveLength(0);

    const dto = await getOrder(order.id);
    expect(dto).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });

    const ops: OpsOverviewDto = (await api.http.get('/api/ops').query({ status: 'failed' })).body;
    expect(ops.notifications.map((x) => x.id)).toContain(n.id);
  });

  it('can be retried manually after failing permanently, and is then delivered exactly once', async () => {
    failing.email = true;
    const order = await paidOrder();
    await waitFor(async () => (await notification(order.id))?.status === 'failed');
    const n = (await notification(order.id))!;

    failing.email = false;
    await api.http.post(`/api/ops/notifications/${n.id}/retry`).expect(202);
    await waitFor(async () => (await notification(order.id))?.status === 'sent');

    expect(await messagesWithId(`${n.id}@fena.local`)).toHaveLength(1);
    // only failed notifications can be retried
    const again = await api.http.post(`/api/ops/notifications/${n.id}/retry`);
    expect(again.status).toBe(409);
  });
});

describe('refunds', () => {
  it('only a paid order can be refunded', async () => {
    const order = await api.http
      .post('/api/orders')
      .send({ email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 1 }] })
      .expect(201);
    const res = await api.http.post(`/api/orders/${order.body.id}/refund`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('invalid_transition');
  });

  it('is accepted, processed by the worker, and confirmed by email', async () => {
    const order = await paidOrder();
    const desksBefore = (
      await api.prisma.product.findUniqueOrThrow({ where: { id: 'prd_oak_desk' } })
    ).inStock;

    const accepted = await api.http
      .post(`/api/orders/${order.id}/refund`)
      .set('Idempotency-Key', 'refund-key-01')
      .expect(202);
    expect(accepted.body).toMatchObject({
      status: 'refund_requested',
      paymentStatus: 'refund_pending',
      availableActions: [],
      refund: { status: 'pending', amountMinor: order.totalMinor },
    });

    // same key → replay; no key → a second refund is refused
    const replay = await api.http
      .post(`/api/orders/${order.id}/refund`)
      .set('Idempotency-Key', 'refund-key-01')
      .expect(202);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect((await api.http.post(`/api/orders/${order.id}/refund`)).status).toBe(409);

    await waitFor(async () => (await getOrder(order.id)).status === 'refunded');
    const refunded = await getOrder(order.id);
    expect(refunded).toMatchObject({
      paymentStatus: 'refunded',
      refund: { status: 'succeeded', attempts: 1 },
    });
    expect(refunded.refundedAt).not.toBeNull();

    // no restock, completed counter unchanged (see DECISIONS)
    const desksAfter = (
      await api.prisma.product.findUniqueOrThrow({ where: { id: 'prd_oak_desk' } })
    ).inStock;
    expect(desksAfter).toBe(desksBefore);

    await waitFor(
      async () => (await notification(order.id, 'refund_confirmation'))?.status === 'sent',
    );
    const n = (await notification(order.id, 'refund_confirmation'))!;
    const [mail] = await messagesWithId(`${n.id}@fena.local`);
    expect(mail!.Subject).toBe(`Refund processed for ${order.reference}`);
  });

  it('stays refund_requested when the provider keeps failing, and succeeds on manual retry', async () => {
    failing.refund = true;
    const order = await paidOrder();
    await api.http.post(`/api/orders/${order.id}/refund`).expect(202);

    await waitFor(async () => (await getOrder(order.id)).refund?.status === 'failed');
    const failed = await getOrder(order.id);
    expect(failed).toMatchObject({
      status: 'refund_requested',
      paymentStatus: 'refund_pending',
      refund: { status: 'failed', attempts: 5 },
    });
    expect(failed.refund!.lastError).toMatch(/Simulated refund failure/);

    failing.refund = false;
    await api.http.post(`/api/ops/refunds/${failed.refund!.id}/retry`).expect(202);
    await waitFor(async () => (await getOrder(order.id)).status === 'refunded');
    expect((await getOrder(order.id)).refund).toMatchObject({ status: 'succeeded', attempts: 6 });
  });
});

describe('final-failure backstop', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks an email failed even when attempts die before reaching SMTP', async () => {
    const service = worker.app.get(NotificationsService);
    vi.spyOn(service, 'deliver').mockRejectedValue(new Error('database connection lost'));

    const order = await paidOrder();
    await waitFor(async () => (await notification(order.id))?.status === 'failed');
    expect((await notification(order.id))!.lastError).toBe('database connection lost');
  });

  it('marks a refund failed even when attempts die outside the provider call', async () => {
    const order = await paidOrder();
    vi.spyOn(worker.app.get(RefundsService), 'process').mockRejectedValue(
      new Error('worker crashed'),
    );
    await api.http.post(`/api/orders/${order.id}/refund`).expect(202);

    await waitFor(async () => (await getOrder(order.id)).refund?.status === 'failed');
    expect((await getOrder(order.id)).refund!.lastError).toBe('worker crashed');
  });
});
