import { defineConfig } from 'vitest/config';

/** The core's cost measurements: pnpm --filter @segvue/core bench. Not part of pnpm test. */
export default defineConfig({
  test: { include: ['bench/**/*.perf.ts'], testTimeout: 900_000 },
});
