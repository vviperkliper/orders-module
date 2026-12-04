import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { ApiModule } from './api.module.js';
import type { Env } from './config/env.js';
import { configureHttpApp } from './http-app.js';

async function bootstrap() {
  const app = await NestFactory.create(ApiModule, { bufferLogs: true });
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.useLogger(app.get(Logger));
  configureHttpApp(app, { swagger: true });
  app.enableCors({ origin: config.get('WEB_ORIGIN', { infer: true }) });
  app.enableShutdownHooks();

  const port = config.get('API_PORT', { infer: true });
  await app.listen(port);
  app.get(Logger).log(`API listening on http://localhost:${port}/api (docs: /api/docs)`);
}

await bootstrap();
