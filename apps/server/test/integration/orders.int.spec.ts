import type { OrderDto, QuoteDto } from '@fena/shared';
import { createTestApp, type TestContext } from './test-app.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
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

const createOrder = (body: object, key?: string) => {
  const req = ctx.http.post('/api/orders').send(body);
  return key ? req.set('Idempotency-Key', key) : req;
};
const stockOf = async (id: string) =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).inStock;

describe('POST /api/orders/quote vs POST /api/orders', () => {
  it('creates an order with exactly the quoted totals and lines', async () => {
    const body = { email: alice, items: deskAndLamp, couponCode: 'FURNITURE15' };
    const quote: QuoteDto = (await ctx.http.post('/api/orders/quote').send(body).expect(200)).body;

    const res = await createOrder({ ...body, expectedTotalMinor: quote.totalMinor }).expect(201);
    const order: OrderDto = res.body;

    expect(order.totalMinor).toBe(34997);
    for (const key of ['subtotalMinor', 'discountMinor', 'vatMinor', 'totalMinor'] as const) {
      expect(order[key]).toBe(quote[key]);
    }
    expect(order.lines).toEqual(expect.arrayContaining(quote.lines));
    expect(order).toMatchObject({
      status: 'pending_payment',
      paymentStatus: 'pending',
      availableActions: ['pay'],
      reference: 'ORD-000001',
    });
  });

  it('expires 10 minutes after creation, measured on the database clock', async () => {
    const order: OrderDto = (await createOrder({ email: alice, items: deskAndLamp }).expect(201))
      .body;
    expect(Date.parse(order.expiresAt) - Date.parse(order.createdAt)).toBe(600_000);
  });

  it('rejects creation when the total differs from the quoted one (price_changed)', async () => {
    const res = await createOrder({ email: alice, items: deskAndLamp, expectedTotalMinor: 1 });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'price_changed', details: { totalMinor: 39479 } });
    expect(await ctx.prisma.order.count()).toBe(0);
  });
});

describe('order creation rules', () => {
  it.each([
    [
      'unknown customer',
      { email: 'ghost@example.com', items: deskAndLamp },
      404,
      'customer_not_found',
    ],
    [
      'unknown product',
      { email: alice, items: [{ productId: 'nope', quantity: 1 }] },
      404,
      'product_not_found',
    ],
    [
      'no price in the order currency',
      { email: 'sean@example.ie', items: [{ productId: 'prd_smart_kettle_uk', quantity: 1 }] },
      422,
      'product_not_purchasable',
    ],
    [
      'out of stock, no backorders',
      { email: alice, items: [{ productId: 'prd_three_seat_sofa', quantity: 1 }] },
      409,
      'insufficient_stock',
    ],
    [
      'coupon of another customer',
      { email: alice, items: deskAndLamp, couponCode: 'ELECTRO20' },
      404,
      'coupon_not_found',
    ],
    ['invalid body', { email: 'not-an-email', items: [] }, 422, 'validation_failed'],
  ])('%s → %i %s', async (_case, body, status, code) => {
    const res = await createOrder(body);
    expect(res.status).toBe(status);
    expect(res.body.code).toBe(code);
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it('reserves stock, and allows backorders below zero when the product permits it', async () => {
    await createOrder({
      email: alice,
      items: [
        { productId: 'prd_oak_desk', quantity: 2 },
        { productId: 'prd_walnut_bookshelf', quantity: 1 },
      ],
    }).expect(201);
    expect(await stockOf('prd_oak_desk')).toBe(10);
    expect(await stockOf('prd_walnut_bookshelf')).toBe(-1);
  });

  it('rolls everything back when one line lacks stock', async () => {
    const res = await createOrder({
      email: alice,
      items: [
        { productId: 'prd_oak_desk', quantity: 1 },
        { productId: 'prd_4k_monitor', quantity: 2 },
      ],
    });
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ productId: 'prd_4k_monitor', available: 1 });
    expect(await stockOf('prd_oak_desk')).toBe(12);
    expect(await ctx.prisma.order.count()).toBe(0);
  });
});

describe('concurrency', () => {
  it('sells the last unit exactly once when many customers race for it', async () => {
    const buyers = ['alice@example.com', 'bob@example.com', 'max@example.com', 'eva@example.com'];
    const results = await Promise.all(
      [...buyers, ...buyers].map((email) =>
        createOrder({ email, items: [{ productId: 'prd_4k_monitor', quantity: 1 }] }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    // eva pays in EUR: the monitor has a EUR price, so all 8 compete for the same unit
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(7);
    expect(await stockOf('prd_4k_monitor')).toBe(0);
    expect(await ctx.prisma.order.count()).toBe(1);
  });

  it('lets only one of two concurrent orders reserve the same coupon', async () => {
    const body = { email: alice, items: deskAndLamp, couponCode: 'WELCOME10' };
    const [a, b] = await Promise.all([createOrder(body), createOrder(body)]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    const loser = a.status === 422 ? a : b;
    expect(loser.body).toMatchObject({
      code: 'coupon_not_eligible',
      details: { reason: 'reserved' },
    });
    // the loser's stock reservation was rolled back
    expect(await stockOf('prd_oak_desk')).toBe(11);
  });

  it('rejects a coupon already held by an unpaid order', async () => {
    const body = { email: alice, items: deskAndLamp, couponCode: 'FURNITURE15' };
    await createOrder(body).expect(201);
    const res = await createOrder(body);
    expect(res.status).toBe(422);
    expect(res.body.details).toMatchObject({ reason: 'reserved' });

    const quote: QuoteDto = (
      await ctx.http.post('/api/orders/quote').send({ email: alice, items: deskAndLamp })
    ).body;
    expect(quote.couponOptions.find((c) => c.code === 'FURNITURE15')).toMatchObject({
      eligible: false,
      reason: 'reserved',
    });
  });
});

describe('Idempotency-Key', () => {
  const body = { email: alice, items: deskAndLamp };

  it('replays the original order instead of creating a duplicate', async () => {
    const first = await createOrder(body, 'retry-key-0001').expect(201);
    const second = await createOrder(body, 'retry-key-0001').expect(201);

    expect(second.body.id).toBe(first.body.id);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(await ctx.prisma.order.count()).toBe(1);
    expect(await stockOf('prd_oak_desk')).toBe(11);
  });

  it('handles the same key sent twice at the same time as one request', async () => {
    const [a, b] = await Promise.all([
      createOrder(body, 'retry-key-0002'),
      createOrder(body, 'retry-key-0002'),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await ctx.prisma.order.count()).toBe(1);
  });

  it('rejects reusing a key for a different request', async () => {
    await createOrder(body, 'retry-key-0003').expect(201);
    const res = await createOrder(
      { email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 1 }] },
      'retry-key-0003',
    );
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('idempotency_key_reused');
  });

  it('does not cache failures: the same key can succeed once the problem is gone', async () => {
    const sofa = { email: alice, items: [{ productId: 'prd_three_seat_sofa', quantity: 1 }] };
    expect((await createOrder(sofa, 'retry-key-0004')).status).toBe(409);
    await ctx.prisma.product.update({ where: { id: 'prd_three_seat_sofa' }, data: { inStock: 1 } });
    await createOrder(sofa, 'retry-key-0004').expect(201);
  });
});

describe('reading orders', () => {
  it('lists a customer’s orders newest first with cursor pagination', async () => {
    for (let i = 0; i < 3; i++) {
      await createOrder({
        email: alice,
        items: [{ productId: 'prd_ceramic_mug', quantity: i + 1 }],
      });
    }
    const page1 = (await ctx.http.get('/api/orders').query({ email: alice, limit: 2 }).expect(200))
      .body;
    expect(page1.items.map((o: OrderDto) => o.reference)).toEqual(['ORD-000003', 'ORD-000002']);
    expect(page1.nextCursor).toBe(page1.items[1].id);

    const page2 = (
      await ctx.http
        .get('/api/orders')
        .query({ email: alice, limit: 2, cursor: page1.nextCursor })
        .expect(200)
    ).body;
    expect(page2.items.map((o: OrderDto) => o.reference)).toEqual(['ORD-000001']);
    expect(page2.nextCursor).toBeNull();
  });

  it('only lists the requested customer’s orders', async () => {
    await createOrder({ email: alice, items: deskAndLamp }).expect(201);
    const res = await ctx.http.get('/api/orders').query({ email: 'bob@example.com' }).expect(200);
    expect(res.body.items).toEqual([]);
  });

  it('returns 404 for an unknown order and 422 for a malformed id', async () => {
    const missing = await ctx.http.get('/api/orders/01900000-0000-7000-8000-000000000000');
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('order_not_found');
    expect((await ctx.http.get('/api/orders/abc')).status).toBe(422);
  });
});
