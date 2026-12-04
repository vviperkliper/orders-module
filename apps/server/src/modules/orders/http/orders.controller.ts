import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  IDEMPOTENCY_KEY_HEADER,
  idempotencyKeySchema,
  listOrdersQuerySchema,
  orderListSchema,
  orderRequestSchema,
  orderSchema,
  paymentRequestSchema,
  paymentResultSchema,
  quoteSchema,
  type ListOrdersQuery,
  type OrderDto,
  type OrderListDto,
  type OrderRequest,
  type PaymentRequest,
  type PaymentResultDto,
  type QuoteDto,
} from '@fena/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../../common/errors.js';
import { openApi } from '../../../common/openapi.js';
import { OrdersService } from '../application/orders.service.js';
import { PaymentsService } from '../application/payments.service.js';
import { RefundsService } from '../application/refunds.service.js';

const orderIdSchema = z.uuid();

@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly refunds: RefundsService,
  ) {}

  @Post('quote')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Price a cart without creating an order',
    description: 'Same pricing path as order creation. Also evaluates the customer’s coupons.',
  })
  @ApiOkResponse({ schema: openApi(quoteSchema) })
  quote(@Body({ schema: orderRequestSchema }) body: OrderRequest): Promise<QuoteDto> {
    return this.orders.quote(body);
  }

  @Post()
  @ApiOperation({
    summary: 'Create an order (reserves stock and coupon; unpaid orders expire)',
  })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description: 'Retrying with the same key returns the original response instead of a duplicate',
  })
  @ApiCreatedResponse({ schema: openApi(orderSchema) })
  async create(
    @Body({ schema: orderRequestSchema }) body: OrderRequest,
    @Headers(IDEMPOTENCY_KEY_HEADER) rawKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OrderDto> {
    const { order, replayed } = await this.orders.create(body, parseIdempotencyKey(rawKey));
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return order;
  }

  @Get()
  @ApiOperation({ summary: 'List a customer’s orders, newest first (cursor pagination)' })
  @ApiOkResponse({ schema: openApi(orderListSchema) })
  list(@Query({ schema: listOrdersQuerySchema }) query: ListOrdersQuery): Promise<OrderListDto> {
    return this.orders.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Order details, statuses and currently available actions' })
  @ApiOkResponse({ schema: openApi(orderSchema) })
  get(@Param('id', { schema: orderIdSchema }) id: string): Promise<OrderDto> {
    return this.orders.get(id);
  }

  @Post(':id/payments')
  @ApiOperation({
    summary: 'Simulate a payment attempt (success or failure)',
    description:
      'Success confirms the order only while it is unpaid and within its payment window. ' +
      'A failed attempt is recorded and the order stays payable until it expires.',
  })
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: false })
  @ApiCreatedResponse({ schema: openApi(paymentResultSchema) })
  async pay(
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: paymentRequestSchema }) body: PaymentRequest,
    @Headers(IDEMPOTENCY_KEY_HEADER) rawKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PaymentResultDto> {
    const { result, replayed } = await this.payments.pay(id, body, parseIdempotencyKey(rawKey));
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result;
  }

  @Post(':id/refund')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Request a full refund of a paid order',
    description:
      'Accepted for asynchronous processing: the order becomes refund_requested and is ' +
      'refunded by the worker (simulated payment provider, retried on failure).',
  })
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: false })
  @ApiAcceptedResponse({ schema: openApi(orderSchema) })
  async refund(
    @Param('id', { schema: orderIdSchema }) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) rawKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OrderDto> {
    const { order, replayed } = await this.refunds.request(id, parseIdempotencyKey(rawKey));
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return order;
  }
}

function parseIdempotencyKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('validation_failed', 'Invalid Idempotency-Key header', {
      issues: [{ path: IDEMPOTENCY_KEY_HEADER, message: 'Must be 8–100 characters' }],
    });
  }
  return parsed.data;
}
