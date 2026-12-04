import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ListOrdersQuery, OrderDto, OrderListDto, OrderRequest, QuoteDto } from '@fena/shared';
import { AppError } from '../../../common/errors.js';
import type { Env } from '../../../config/env.js';
import {
  claimIdempotencyKey,
  hashRequest,
  storeIdempotentResponse,
} from '../../../infrastructure/idempotency/idempotency.js';
import { withTransactionRetry } from '../../../infrastructure/prisma/db-errors.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import { DomainError } from '../domain/index.js';
import {
  ORDER_EXPIRATION_SCHEDULER,
  type OrderExpirationScheduler,
} from './order-expiration.scheduler.js';
import { orderDetailsInclude, toOrderDto, toOrderSummaryDto, toQuoteDto } from './order.mapper.js';
import { prepareOrder, type Db, type PreparedOrder } from './prepare-order.js';

export interface CreateOrderResult {
  order: OrderDto;
  replayed: boolean;
}

const CREATE_SCOPE = 'orders.create';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly paymentTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ORDER_EXPIRATION_SCHEDULER) private readonly scheduler: OrderExpirationScheduler,
    config: ConfigService<Env, true>,
  ) {
    this.paymentTtlSeconds = config.get('ORDER_PAYMENT_TTL_SECONDS', { infer: true });
  }

  async quote(request: OrderRequest): Promise<QuoteDto> {
    return toQuoteDto(await prepareOrder(this.prisma, request));
  }

  /**
   * One transaction: claim idempotency key → price (same path as quote) → reserve stock
   * → insert order → reserve coupon → store response. Any failure rolls everything back.
   * The expiration job is scheduled only after commit.
   */
  async create(request: OrderRequest, idempotencyKey?: string): Promise<CreateOrderResult> {
    const requestHash = hashRequest(request);

    const result = await withTransactionRetry(() =>
      this.prisma.$transaction(
        async (tx): Promise<CreateOrderResult> => {
          if (idempotencyKey) {
            const claim = await claimIdempotencyKey(tx, CREATE_SCOPE, idempotencyKey, requestHash);
            if (claim.kind === 'replay') {
              return { order: claim.body as OrderDto, replayed: true };
            }
          }

          const [clock] = await tx.$queryRaw<{ now: Date; expires_at: Date }[]>`
          SELECT now() AS now, now() + make_interval(secs => ${this.paymentTtlSeconds}) AS expires_at`;
          const { now, expires_at: expiresAt } = clock!;

          const prepared = await prepareOrder(tx, request);
          assertExpectedTotal(prepared, request.expectedTotalMinor);
          await reserveStock(tx, prepared);

          const { priced, customer, coupon } = prepared;
          const created = await tx.order.create({
            data: {
              customerId: customer.id,
              customerEmail: customer.email,
              customerName: customer.name,
              deliveryCountry: priced.deliveryCountry,
              currency: priced.currency,
              vatRateBp: priced.vatRateBp,
              couponId: priced.coupon?.id ?? null,
              couponCode: priced.coupon?.code ?? null,
              couponPercentage: priced.coupon?.percentage ?? null,
              couponCategory: priced.coupon?.category ?? null,
              subtotalMinor: priced.subtotalMinor,
              discountMinor: priced.discountMinor,
              vatMinor: priced.vatMinor,
              totalMinor: priced.totalMinor,
              // Both from DB transaction time: Prisma's @default(now()) would use the app clock
              createdAt: now,
              expiresAt,
              items: { create: priced.lines },
            },
            select: { id: true },
          });

          if (coupon) await reserveCoupon(tx, coupon.id, customer.id, created.id);

          const order = toOrderDto(
            await tx.order.findUniqueOrThrow({
              where: { id: created.id },
              include: orderDetailsInclude,
            }),
            now,
          );
          if (idempotencyKey) {
            await storeIdempotentResponse(tx, CREATE_SCOPE, idempotencyKey, 201, order);
          }
          return { order, replayed: false };
        },
        { timeout: 10_000 },
      ),
    );

    if (result.replayed) {
      // Replay identifies the order; its *current* state is returned (it may be paid or expired by now)
      return { order: await this.get(result.order.id), replayed: true };
    }
    await this.scheduleExpiration(result.order);
    return result;
  }

  async get(id: string): Promise<OrderDto> {
    const [order, now] = await Promise.all([
      this.prisma.order.findUnique({ where: { id }, include: orderDetailsInclude }),
      this.dbNow(),
    ]);
    if (!order) throw new AppError('order_not_found', 'Order not found', { id });
    return toOrderDto(order, now);
  }

  async list({ email, limit, cursor }: ListOrdersQuery): Promise<OrderListDto> {
    const customer = await this.prisma.customer.findUnique({ where: { email } });
    if (!customer) {
      throw new AppError('customer_not_found', 'No customer is registered with this email', {
        email,
      });
    }
    const rows = await this.prisma.order.findMany({
      where: { customerId: customer.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { _count: { select: { items: true } } },
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(toOrderSummaryDto),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  private async dbNow(): Promise<Date> {
    const [row] = await this.prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    return row!.now;
  }

  /** Best effort: the sweeper expires the order anyway if this fails (e.g. Redis down). */
  private async scheduleExpiration(order: OrderDto): Promise<void> {
    const delayMs = Date.parse(order.expiresAt) - Date.parse(order.serverTime);
    try {
      await this.scheduler.scheduleExpiration(order.id, delayMs);
    } catch (error) {
      this.logger.warn(
        { err: error, orderId: order.id },
        'Could not schedule order expiration; the sweeper will expire it',
      );
    }
  }
}

/**
 * Authoritative stock check: a conditional decrement per product, in product-id order so
 * concurrent orders lock rows in the same sequence (no deadlocks). 0 rows → not enough stock.
 */
async function reserveStock(tx: Db, { priced }: PreparedOrder): Promise<void> {
  const lines = [...priced.lines].sort((a, b) => a.productId.localeCompare(b.productId));
  for (const line of lines) {
    const updated = await tx.$executeRaw`
      UPDATE products
      SET in_stock = in_stock - ${line.quantity}, updated_at = now()
      WHERE id = ${line.productId}
        AND (in_stock >= ${line.quantity} OR allow_selling_when_out_of_stock)`;
    if (updated === 0) {
      const current = await tx.product.findUnique({
        where: { id: line.productId },
        select: { inStock: true },
      });
      throw new DomainError('insufficient_stock', `Not enough stock for "${line.productName}"`, {
        productId: line.productId,
        requested: line.quantity,
        available: Math.max(current?.inStock ?? 0, 0),
      });
    }
  }
}

/** The customer confirmed a specific total; never charge a different one silently. */
function assertExpectedTotal({ priced }: PreparedOrder, expected: number | undefined): void {
  if (expected !== undefined && expected !== priced.totalMinor) {
    throw new AppError('price_changed', 'The order total changed since it was quoted', {
      expectedTotalMinor: expected,
      totalMinor: priced.totalMinor,
    });
  }
}

/** Conditional reservation: succeeds only if the coupon is still free right now. */
async function reserveCoupon(
  tx: Db,
  couponId: string,
  customerId: string,
  orderId: string,
): Promise<void> {
  const reserved = await tx.$executeRaw`
    UPDATE discount_coupons
    SET reserved_by_order_id = ${orderId}::uuid
    WHERE id = ${couponId}::uuid
      AND customer_id = ${customerId}
      AND NOT expired
      AND used_at IS NULL
      AND reserved_by_order_id IS NULL`;
  if (reserved === 0) {
    throw new DomainError('coupon_not_eligible', 'This coupon is no longer available', {
      reason: 'reserved',
    });
  }
}
