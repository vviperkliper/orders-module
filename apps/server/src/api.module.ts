import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module.js';
import { HealthModule } from './health/health.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { OperationsModule } from './modules/operations/operations.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';

/** Root module of the HTTP API process. */
@Module({
  imports: [
    CoreModule.forRoot('api'),
    HealthModule,
    CatalogModule,
    CustomersModule,
    OrdersModule,
    OperationsModule,
  ],
})
export class ApiModule {}
