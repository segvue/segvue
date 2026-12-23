import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests in a real Chromium with the built extension loaded
 * (run `pnpm build` first). They play a small local HLS stream, so they need
 * no network.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
});
