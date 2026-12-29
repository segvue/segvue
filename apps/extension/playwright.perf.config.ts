import { defineConfig } from '@playwright/test';

/**
 * Drawing cost of the player page over a long live session (e2e/perf.bench.ts).
 * Run `pnpm build` first, then `pnpm perf`; SEGVUE_PERF_MINUTES sets the length.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.bench\.ts/,
  workers: 1,
  reporter: 'list',
});
