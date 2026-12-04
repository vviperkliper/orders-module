import type { CustomerDto, OpsOverviewDto, ProductDto } from '@fena/shared';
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

describe('GET /api/products', () => {
  it('lists products with availability derived from stock rules', async () => {
    const products: ProductDto[] = (await ctx.http.get('/api/products').expect(200)).body;
    const byId = Object.fromEntries(products.map((p) => [p.id, p]));

    expect(products).toHaveLength(12);
    expect(byId.prd_oak_desk).toMatchObject({ availability: 'in_stock', availableQuantity: 12 });
    expect(byId.prd_4k_monitor).toMatchObject({ availability: 'low_stock', availableQuantity: 1 });
    expect(byId.prd_walnut_bookshelf).toMatchObject({
      availability: 'backorder',
      availableQuantity: null,
    });
    expect(byId.prd_three_seat_sofa).toMatchObject({ availability: 'out_of_stock' });
    expect(byId.prd_smart_kettle_uk!.prices).toEqual({ GBP: 4999, EUR: null });
  });

  it('filters to products sold in a currency', async () => {
    const eur: ProductDto[] = (await ctx.http.get('/api/products?currency=EUR').expect(200)).body;
    expect(eur.map((p) => p.id)).not.toContain('prd_smart_kettle_uk');
    expect(eur.map((p) => p.id)).toContain('prd_wool_rug_eu');
    expect((await ctx.http.get('/api/products?currency=USD')).status).toBe(422);
  });
});

describe('GET /api/customers/lookup', () => {
  it('finds a customer by a normalised email, with coupon statuses', async () => {
    const res = await ctx.http
      .get('/api/customers/lookup')
      .query({ email: '  Alice@Example.COM ' });
    const customer: CustomerDto = res.body;
    expect(res.status).toBe(200);
    expect(customer).toMatchObject({
      id: 'cus_alice',
      deliveryCountry: 'GB',
      orderCurrency: 'GBP',
    });
    expect(customer.coupons.map((c) => [c.code, c.status])).toEqual([
      ['BLACKFRIDAY50', 'expired'],
      ['FURNITURE15', 'available'],
      ['WELCOME10', 'available'],
    ]);
  });

  it('returns 404 for an unknown email and 422 for an invalid one', async () => {
    const missing = await ctx.http
      .get('/api/customers/lookup')
      .query({ email: 'ghost@example.com' });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('customer_not_found');
    expect((await ctx.http.get('/api/customers/lookup').query({ email: 'nope' })).status).toBe(422);
  });
});

describe('GET /api/ops', () => {
  it('reports the outbox backlog', async () => {
    const order = await ctx.http
      .post('/api/orders')
      .send({ email: 'bob@example.com', items: [{ productId: 'prd_ceramic_mug', quantity: 1 }] })
      .expect(201);
    await ctx.http
      .post(`/api/orders/${order.body.id}/payments`)
      .send({ outcome: 'success' })
      .expect(201);

    const ops: OpsOverviewDto = (await ctx.http.get('/api/ops').expect(200)).body;
    // no worker runs in this suite, so the order.paid event is still waiting to be relayed
    expect(ops.outbox.pending).toBe(1);
    expect(ops.outbox.oldestPendingAt).not.toBeNull();
  });
});
