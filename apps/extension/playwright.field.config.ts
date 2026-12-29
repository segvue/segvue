import { defineConfig } from '@playwright/test';

/**
 * The field run: public test streams over the network, in the built extension
 * (run `pnpm build` first). Weekly in CI; it reports what SegVue saw and fails
 * only when a page of SegVue throws.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.real.ts',
  timeout: 180_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
});
