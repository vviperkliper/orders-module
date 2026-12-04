import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { maintenanceUrl, TEST_DATABASE_URL } from './test-env.js';

/** Arbitrary constant identifying "an integration run is using the test DB / Redis prefix". */
const RUN_LOCK_KEY = 4_204_242;

/**
 * Once per run: refuse to start if another integration run is active, create the test database
 * if needed and apply the real migrations to it. Two concurrent runs would truncate the database
 * and wipe the queues under each other, producing confusing failures (it happened once).
 */
export default async function setup() {
  const { url, dbName } = maintenanceUrl(TEST_DATABASE_URL);
  if (!/^[a-z0-9_]+$/.test(dbName) || !dbName.endsWith('_test')) {
    throw new Error(`Refusing to use "${dbName}" as a test database (must end with _test)`);
  }

  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const exists = await admin.$queryRaw<
      unknown[]
    >`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;
    if (exists.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  } catch (error) {
    throw new Error(
      `Cannot reach Postgres for integration tests. Is it running? (pnpm infra:up)\n${String(error)}`,
    );
  } finally {
    await admin.$disconnect();
  }

  // Session-level advisory lock on one dedicated, never-idle-closed connection, held all run long
  const lock = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, max: 1, idleTimeoutMillis: 0 }),
  });
  const [row] = await lock.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_lock(${RUN_LOCK_KEY}) AS locked`;
  if (!row?.locked) {
    await lock.$disconnect();
    throw new Error(
      'Another integration test run is in progress (it holds the test-DB lock). Wait for it to finish.',
    );
  }

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  return async function teardown() {
    await lock.$queryRaw`SELECT pg_advisory_unlock(${RUN_LOCK_KEY})`;
    await lock.$disconnect();
  };
}
