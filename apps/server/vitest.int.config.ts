import { defineConfig } from 'vitest/config';
import { TEST_DATABASE_URL } from './test/integration/test-env.js';

/**
 * Integration tests: real Nest app + real Postgres (separate *_test database).
 * Files run sequentially because they share one database.
 */
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.int.spec.ts'],
    globalSetup: ['test/integration/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      DATABASE_URL: TEST_DATABASE_URL,
      QUEUE_PREFIX: 'fena-test',
      // fast retries: 5 attempts complete in well under a second
      QUEUE_BACKOFF_MS: '20',
      EMAIL_FAILURE_RATE: '0',
      REFUND_FAILURE_RATE: '0',
      ORDER_PAYMENT_TTL_SECONDS: '600',
    },
  },
});
