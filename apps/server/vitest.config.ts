import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    // integration tests need Postgres: run them with `pnpm test:int`
    exclude: ['test/integration/**', '**/node_modules/**'],
  },
});
