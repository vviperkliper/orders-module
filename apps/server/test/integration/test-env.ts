import { config } from 'dotenv';

/**
 * Integration tests run against a dedicated database on the docker-compose Postgres
 * (never the dev database): TEST_DATABASE_URL, or DATABASE_URL with the db name suffixed `_test`.
 */
config({ path: ['.env', '../../.env'], quiet: true });

function deriveTestUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('Set DATABASE_URL or TEST_DATABASE_URL (see .env.example)');
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(/^\//, '')}_test`;
  return url.toString();
}

export const TEST_DATABASE_URL = deriveTestUrl();

export function maintenanceUrl(testUrl: string): { url: string; dbName: string } {
  const url = new URL(testUrl);
  const dbName = url.pathname.replace(/^\//, '');
  url.pathname = '/postgres';
  url.search = '';
  return { url: url.toString(), dbName };
}
