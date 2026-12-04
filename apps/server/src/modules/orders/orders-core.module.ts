import { Module } from '@nestjs/common';
import { OrderExpirationService } from './application/order-expiration.service.js';
import { ORDER_EXPIRATION_SCHEDULER } from './application/order-expiration.scheduler.js';
import { OrdersService } from './application/orders.service.js';
import { PaymentsService } from './application/payments.service.js';
import { RefundsService } from './application/refunds.service.js';
import { FailureInjector } from '../../infrastructure/simulation/failure-injector.js';
import { BullMqExpirationScheduler } from './infrastructure/bullmq-expiration.scheduler.js';

/** Orders use cases, shared by the API (HTTP) and the worker (jobs). No controllers here. */
@Module({
  providers: [
    OrdersService,
    PaymentsService,
    OrderExpirationService,
    RefundsService,
    FailureInjector,
    { provide: ORDER_EXPIRATION_SCHEDULER, useClass: BullMqExpirationScheduler },
  ],
  exports: [OrdersService, PaymentsService, OrderExpirationService, RefundsService],
})
export class OrdersCoreModule {}
