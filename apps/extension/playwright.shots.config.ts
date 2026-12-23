import { defineConfig } from '@playwright/test';

/**
 * Chrome Web Store screenshots (1280×800) of the built extension, in each
 * language. Run `pnpm build` first, then `pnpm shots`; files go to
 * store/screenshots/<lang>/.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.shot\.ts/,
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
});
