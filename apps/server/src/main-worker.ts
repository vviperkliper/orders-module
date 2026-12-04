import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { WorkerModule } from './worker.module.js';
import type { Env } from './config/env.js';

async function bootstrap() {
  const app = await NestFactory.create(WorkerModule, { bufferLogs: true });
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.useLogger(app.get(Logger));
  // Lets in-flight jobs finish on SIGTERM once queue processors are registered
  app.enableShutdownHooks();

  const port = config.get('WORKER_HEALTH_PORT', { infer: true });
  await app.listen(port);
  app.get(Logger).log(`Worker started (health on http://localhost:${port}/health)`);
}

await bootstrap();
