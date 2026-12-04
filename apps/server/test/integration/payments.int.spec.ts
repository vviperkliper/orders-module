import type { OrderDto, PaymentResultDto } from '@fena/shared';
import { OrderExpirationService } from '../../src/modules/orders/application/order-expiration.service.js';
import { createTestApp, type TestContext } from './test-app.js';

let ctx: TestContext;
let expiration: OrderExpirationService;

beforeAll(async () => {
  ctx = await createTestApp();
  expiration = ctx.app.get(OrderExpirationService);
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await ctx.reset();
});

const alice = 'alice@example.com';
const deskAndLamp = [
  { productId: 'prd_oak_desk', quantity: 1 },
  { productId: 'prd_arc_lamp', quantity: 1 },
];

async function createOrder(couponCode?: string): Promise<OrderDto> {
  return (
    await ctx.http
      .post('/api/orders')
      .send({ email: alice, items: deskAndLamp, ...(couponCode ? { couponCode } : {}) })
      .expect(201)
  ).body;
}
const pay = (id: string, body: object = { outcome: 'success' }, key?: string) => {
  const req = ctx.http.post(`/api/orders/${id}/payments`).send(body);
  return key ? req.set('Idempotency-Key', key) : req;
};

async function snapshot(orderId: string) {
  const [order, desk, coupon, customer, outbox] = await Promise.all([
    ctx.prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
    ctx.prisma.product.findUniqueOrThrow({ where: { id: 'prd_oak_desk' } }),
    ctx.prisma.discountCoupon.findFirst({ where: { code: 'FURNITURE15' } }),
    ctx.prisma.customer.findUniqueOrThrow({ where: { email: alice } }),
    ctx.prisma.outboxEvent.findMany({ where: { aggregateId: orderId } }),
  ]);
  return {
    status: order.status,
    paymentStatus: order.paymentStatus,
    deskStock: desk.inStock,
    couponReservedBy: coupon?.reservedByOrderId ?? null,
    couponUsed: coupon?.usedAt != null,
    completed: customer.completedOrdersCount,
    abandoned: customer.abandonedOrdersCount,
    outbox: outbox.map((e) => e.type),
  };
}

describe('POST /api/orders/:id/payments', () => {
  it('confirms the order and, atomically, consumes the coupon, counts the order and writes order.paid', async () => {
    const order = await createOrder('FURNITURE15');
    const res = await pay(order.id).expect(201);
    const result: PaymentResultDto = res.body;

    expect(result.attempt).toMatchObject({ outcome: 'succeeded', failureReason: null });
    expect(result.order).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
      availableActions: ['request_refund'],
    });
    expect(result.order.paidAt).not.toBeNull();
    expect(await snapshot(order.id)).toEqual({
      status: 'confirmed',
      paymentStatus: 'paid',
      deskStock: 11,
      couponReservedBy: order.id, // keeps pointing at the order that consumed it
      couponUsed: true,
      completed: 5, // seed: 4
      abandoned: 1, // seed: 1, unchanged
      outbox: ['order.paid'],
    });
  });

  it('records a failed attempt and keeps the order payable until it succeeds', async () => {
    const order = await createOrder();
    const failed: PaymentResultDto = (
      await pay(order.id, { outcome: 'failure', failureReason: 'insufficient_funds' }).expect(201)
    ).body;
    expect(failed.attempt).toMatchObject({
      outcome: 'failed',
      failureReason: 'insufficient_funds',
    });
    expect(failed.order).toMatchObject({ status: 'pending_payment', availableActions: ['pay'] });
    expect((await snapshot(order.id)).outbox).toEqual([]);

    const ok: PaymentResultDto = (await pay(order.id).expect(201)).body;
    expect(ok.order.status).toBe('confirmed');
    expect(ok.order.paymentAttempts.map((a) => a.outcome)).toEqual(['failed', 'succeeded']);
  });

  it('rejects a second successful payment (no double charge, no second email)', async () => {
    const order = await createOrder();
    await pay(order.id).expect(201);
    const res = await pay(order.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('invalid_transition');
    expect((await snapshot(order.id)).outbox).toEqual(['order.paid']);
  });

  it('rejects payment after the payment window closed, even before the expiry job ran', async () => {
    const order = await createOrder();
    await ctx.makeOverdue(order.id);

    for (const outcome of ['success', 'failure']) {
      const res = await pay(order.id, { outcome });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('order_expired');
    }
    expect(await ctx.prisma.paymentAttempt.count()).toBe(0);
    expect((await ctx.http.get(`/api/orders/${order.id}`)).body.availableActions).toEqual([]);
  });

  it('replays an idempotent payment instead of charging twice', async () => {
    const order = await createOrder();
    const first = await pay(order.id, { outcome: 'success' }, 'pay-key-0001').expect(201);
    const second = await pay(order.id, { outcome: 'success' }, 'pay-key-0001').expect(201);
    expect(second.body.attempt.id).toBe(first.body.attempt.id);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(await ctx.prisma.paymentAttempt.count()).toBe(1);
  });

  it('returns 404 for an unknown order', async () => {
    const res = await pay('01900000-0000-7000-8000-000000000000');
    expect(res.status).toBe(404);
  });
});

describe('order expiration', () => {
  it('does nothing before the deadline', async () => {
    const order = await createOrder('FURNITURE15');
    expect(await expiration.expire(order.id)).toBe(false);
    expect((await snapshot(order.id)).status).toBe('pending_payment');
  });

  it('expires an overdue order: restores stock, releases the coupon, counts it abandoned — once', async () => {
    const order = await createOrder('FURNITURE15');
    await ctx.makeOverdue(order.id);

    expect(await expiration.expire(order.id)).toBe(true);
    expect(await expiration.expire(order.id)).toBe(false); // second job / sweeper: no-op

    expect(await snapshot(order.id)).toEqual({
      status: 'cancelled',
      paymentStatus: 'expired',
      deskStock: 12,
      couponReservedBy: null,
      couponUsed: false,
      completed: 4,
      abandoned: 2,
      outbox: [],
    });
    const dto: OrderDto = (await ctx.http.get(`/api/orders/${order.id}`)).body;
    expect(dto).toMatchObject({
      status: 'cancelled',
      paymentStatus: 'expired',
      availableActions: [],
    });
    expect(dto.expiredAt).not.toBeNull();
  });

  it('never expires a paid order', async () => {
    const order = await createOrder();
    await pay(order.id).expect(201);
    await ctx.makeOverdue(order.id);
    expect(await expiration.expire(order.id)).toBe(false);
    expect((await snapshot(order.id)).status).toBe('confirmed');
  });

  it('sweeps all overdue orders; two concurrent sweepers expire each order exactly once', async () => {
    const orders = [];
    for (let i = 0; i < 5; i++) orders.push(await createOrder());
    const notDue = await createOrder();
    for (const o of orders) await ctx.makeOverdue(o.id);

    const [a, b] = await Promise.all([expiration.sweep(), expiration.sweep()]);
    expect(a + b).toBe(5);

    expect(await ctx.prisma.order.count({ where: { status: 'cancelled' } })).toBe(5);
    expect((await snapshot(notDue.id)).status).toBe('pending_payment');
    const after = await snapshot(notDue.id);
    expect(after.abandoned).toBe(1 + 5);
    expect(after.deskStock).toBe(12 - 1); // only the not-due order still holds a desk
  });
});

describe('payment vs expiration race', () => {
  /**
   * Deterministic interleaving: a third transaction holds the order row lock while
   * (1) a payment starts *before* the deadline and (2) an expiration starts *after* it.
   * Both then wait on the same row; whichever gets it first wins, the other must no-op.
   */
  it('lets exactly one of payment and expiration win, leaving consistent state', async () => {
    const order = await createOrder('FURNITURE15');
    await ctx.prisma.$executeRaw`
      UPDATE orders SET expires_at = now() + interval '400 milliseconds' WHERE id = ${order.id}::uuid`;

    const blocker = ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order.id}::uuid FOR UPDATE`;
      await tx.$executeRaw`SELECT pg_sleep(0.9)`;
    });
    await new Promise((r) => setTimeout(r, 50));
    const payment = pay(order.id).then((r) => r.status); // starts before the deadline
    await new Promise((r) => setTimeout(r, 500));
    const expired = expiration.expire(order.id); // starts after the deadline

    const [, payStatus, didExpire] = await Promise.all([blocker, payment, expired]);
    const state = await snapshot(order.id);

    expect([payStatus === 201, didExpire].filter(Boolean)).toHaveLength(1);
    if (payStatus === 201) {
      expect(state).toMatchObject({ status: 'confirmed', deskStock: 11, couponUsed: true });
      expect(state).toMatchObject({ completed: 5, abandoned: 1, outbox: ['order.paid'] });
    } else {
      expect(payStatus).toBe(409);
      expect(state).toMatchObject({ status: 'cancelled', deskStock: 12, couponReservedBy: null });
      expect(state).toMatchObject({ completed: 4, abandoned: 2, outbox: [] });
    }
  });
});
