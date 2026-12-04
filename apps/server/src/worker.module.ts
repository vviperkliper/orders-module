import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module.js';
import { HealthModule } from './health/health.module.js';
import { OrdersCoreModule } from './modules/orders/orders-core.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OutboxModule } from './modules/outbox/outbox.module.js';
import { ExpirationProcessor } from './worker/expiration.processor.js';
import { JobSchedulers } from './worker/job-schedulers.js';
import { NotificationsProcessor } from './worker/notifications.processor.js';
import { OutboxProcessor } from './worker/outbox.processor.js';
import { RefundsProcessor } from './worker/refunds.processor.js';

/**
 * Root module of the background worker process (queue consumers, scheduled sweeps).
 * It serves only a health endpoint so an orchestrator can probe liveness; it takes no customer traffic.
 */
@Module({
  imports: [
    CoreModule.forRoot('worker'),
    HealthModule,
    OrdersCoreModule,
    OutboxModule,
    NotificationsModule,
  ],
  providers: [
    ExpirationProcessor,
    OutboxProcessor,
    NotificationsProcessor,
    RefundsProcessor,
    JobSchedulers,
  ],
})
export class WorkerModule {}
