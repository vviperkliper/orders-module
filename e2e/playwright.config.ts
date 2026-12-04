import { defineConfig, devices } from '@playwright/test';

const WEB = 'http://localhost:5180';
const isCI = !!process.env.CI;

/**
 * One shared, isolated stack (see start-stack.mjs) → tests run serially.
 * Locally the installed Google Chrome is used (no browser download); CI uses Playwright's Chromium.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(isCI ? {} : { channel: 'chrome' }),
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], ...(isCI ? {} : { channel: 'chrome' }) },
    },
    {
      name: 'mobile',
      grep: /@mobile/,
      use: {
        ...devices['Pixel 7'],
        ...(isCI ? {} : { channel: 'chrome' }),
      },
    },
  ],
  webServer: {
    command: 'node start-stack.mjs',
    url: `${WEB}/api/health/ready`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
