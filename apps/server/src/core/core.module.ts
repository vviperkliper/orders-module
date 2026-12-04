import { randomUUID } from 'node:crypto';
import { type DynamicModule, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { type Env, validateEnv } from '../config/env.js';
import { PrismaModule } from '../infrastructure/prisma/prisma.module.js';
import { QueueModule } from '../infrastructure/queue/queue.module.js';

export type ProcessRole = 'api' | 'worker';

/**
 * Cross-cutting infrastructure shared by every process: validated config, structured logging,
 * the database client and the queues (Redis).
 * `role` is attached to every log line so api and worker output can be told apart in aggregation.
 */
@Module({})
export class CoreModule {
  static forRoot(role: ProcessRole): DynamicModule {
    return {
      module: CoreModule,
      global: true,
      imports: [
        PrismaModule,
        QueueModule,
        ConfigModule.forRoot({
          isGlobal: true,
          cache: true,
          // cwd is the package dir under pnpm scripts; fall back to the monorepo root .env
          envFilePath: ['.env', '../../.env'],
          validate: validateEnv,
        }),
        LoggerModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (config: ConfigService<Env, true>) => {
            const isDev = config.get('NODE_ENV', { infer: true }) !== 'production';
            return {
              pinoHttp: {
                level: config.get('LOG_LEVEL', { infer: true }),
                base: { role },
                genReqId: (req, res) => {
                  const id = (req.headers['x-request-id'] as string | undefined) ?? randomUUID();
                  res.setHeader('x-request-id', id);
                  return id;
                },
                autoLogging: { ignore: (req) => req.url?.endsWith('/health') ?? false },
                transport: isDev
                  ? {
                      target: 'pino-pretty',
                      options: { singleLine: true, translateTime: 'HH:MM:ss.l' },
                    }
                  : undefined,
              },
            };
          },
        }),
      ],
    };
  }
}
