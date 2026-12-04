/**
 * Starts an isolated copy of the whole system for end-to-end tests:
 * own database (fena_orders_e2e), own Redis key prefix, own ports, short payment TTL.
 * It never touches the development database or the dev servers' ports.
 *
 * Used by playwright.config.ts (webServer). Can also be run by hand: node e2e/start-stack.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = resolve(root, 'apps/server');

export const E2E = {
  apiPort: 4100,
  workerPort: 4101,
  webPort: 5180,
  // Long enough that the lifecycle test (create → fail → pay, ~10 s) never races the deadline
  // on a cold CI runner; short enough that expiration.spec doesn't wait 10 minutes.
  ttlSeconds: 60,
};

const pg = new URL(
  process.env.DATABASE_URL ?? 'postgresql://fena:fena@localhost:5440/fena_orders?schema=public',
);
pg.pathname = '/fena_orders_e2e';

const env = {
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn',
  DATABASE_URL: pg.toString(),
  REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
  QUEUE_PREFIX: 'fena-e2e',
  QUEUE_BACKOFF_MS: '200',
  API_PORT: String(E2E.apiPort),
  WORKER_HEALTH_PORT: String(E2E.workerPort),
  WEB_ORIGIN: `http://localhost:${E2E.webPort}`,
  ORDER_PAYMENT_TTL_SECONDS: String(E2E.ttlSeconds),
  EMAIL_FAILURE_RATE: '0',
  REFUND_FAILURE_RATE: '0',
  VITE_API_PROXY_TARGET: `http://localhost:${E2E.apiPort}`,
};

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, env, stdio: 'inherit' });

run('pnpm', ['--filter', '@fena/shared', 'build'], root);
run('pnpm', ['--filter', '@fena/server', 'build'], root);
run('pnpm', ['exec', 'tsx', 'prisma/prepare-test-db.ts'], server);

const children = [
  spawn('node', ['--enable-source-maps', 'dist/main-api.js'], {
    cwd: server,
    env,
    stdio: 'inherit',
  }),
  spawn('node', ['--enable-source-maps', 'dist/main-worker.js'], {
    cwd: server,
    env,
    stdio: 'inherit',
  }),
  spawn(
    'pnpm',
    ['--filter', '@fena/web', 'exec', 'vite', '--port', String(E2E.webPort), '--strictPort'],
    { cwd: root, env, stdio: 'inherit' },
  ),
];

const stop = () => {
  for (const child of children) child.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) {
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`e2e stack: a process exited with code ${code}`);
      stop();
    }
  });
}
