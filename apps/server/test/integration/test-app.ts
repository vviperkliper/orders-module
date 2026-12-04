import type { INestApplication, Type } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { Logger } from 'nestjs-pino';
import request from 'supertest';
import { ApiModule } from '../../src/api.module.js';
import { configureHttpApp } from '../../src/http-app.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { QUEUES, type QueueName } from '../../src/infrastructure/queue/queues.js';
import { loadSeedData, seedDatabase, type SeedData } from '../../prisma/seed-lib.js';

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  http: ReturnType<typeof request>;
  reset: () => Promise<void>;
  queue: (name: QueueName) => Queue;
  /** Moves an order's deadline into the past (instead of waiting 10 minutes). */
  makeOverdue: (orderId: string) => Promise<void>;
}

/**
 * Boots the real ApiModule (or another root module, e.g. WorkerModule) with the production
 * HTTP pipeline against the test database and a test-only Redis key prefix.
 */
export async function createTestApp(
  rootModule: Type = ApiModule,
  configure: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<TestContext> {
  const moduleRef = await configure(Test.createTestingModule({ imports: [rootModule] })).compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  app.useLogger(app.get(Logger));
  configureHttpApp(app);
  await app.init();

  const prisma = app.get(PrismaService);
  const seed: SeedData = await loadSeedData();

  const queue = (name: QueueName) => app.get<Queue>(getQueueToken(name));

  return {
    app,
    prisma,
    queue,
    http: request(app.getHttpServer()),
    makeOverdue: async (orderId) => {
      await prisma.$executeRaw`
        UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = ${orderId}::uuid`;
    },
    reset: async () => {
      for (const name of Object.values(QUEUES)) await queue(name).obliterate({ force: true });
      await prisma.$executeRawUnsafe(`
        TRUNCATE orders, order_items, payment_attempts, refunds, notifications,
                 outbox_events, idempotency_keys, discount_coupons, products, customers
        RESTART IDENTITY CASCADE`);
      await seedDatabase(prisma, seed);
    },
  };
}
