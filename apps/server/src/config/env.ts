import { z } from 'zod';

/**
 * Environment contract for both processes (api + worker).
 * Validated once at boot: a misconfigured instance fails fast instead of misbehaving later.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  API_PORT: z.coerce.number().int().positive().default(4000),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(4001),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Namespaces BullMQ keys in Redis (tests use their own prefix). */
  QUEUE_PREFIX: z.string().min(1).default('fena'),
  /** Base delay of the exponential retry backoff for queue jobs (tests shorten it). */
  QUEUE_BACKOFF_MS: z.coerce.number().int().positive().default(2000),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  MAIL_FROM: z.string().default('Fena Shop <orders@fena.local>'),

  ORDER_PAYMENT_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  EMAIL_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
  REFUND_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
