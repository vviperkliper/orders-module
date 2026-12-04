import { Module } from '@nestjs/common';
import { OrdersController } from './http/orders.controller.js';
import { OrdersCoreModule } from './orders-core.module.js';

/** HTTP surface of the Orders module (API process only). */
@Module({
  imports: [OrdersCoreModule],
  controllers: [OrdersController],
})
export class OrdersModule {}
