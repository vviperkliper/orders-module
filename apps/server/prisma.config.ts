import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Scripts run from apps/server; the shared .env lives at the monorepo root.
config({ path: ['.env', '../../.env'], quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // `prisma generate` (postinstall) needs no database, so a fresh clone without .env
    // must still install. Commands that do connect fail clearly on this placeholder.
    url: process.env.DATABASE_URL ?? 'postgresql://missing-DATABASE_URL@localhost/unset',
  },
});
