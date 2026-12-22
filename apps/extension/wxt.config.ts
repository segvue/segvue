import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';

const require = createRequire(import.meta.url);

/**
 * hls.js normally starts its transmuxing worker from a blob: URL, which the
 * MV3 extension-page CSP blocks. Ship hls.worker.js as a file instead and
 * point hls.js at it with `workerPath`.
 */
function copyHlsWorker(): void {
  const src = resolve(dirname(require.resolve('hls.js/package.json')), 'dist/hls.worker.js');
  const dest = resolve(import.meta.dirname, 'public/hls.worker.js');
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
}

// Copy before WXT scans public/, so every command (prepare, dev, build)
// sees the file and types `browser.runtime.getURL('/hls.worker.js')`.
copyHlsWorker();

export default defineConfig({
  vite: () => ({
    plugins: [preact()],
  }),
  manifest: {
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    permissions: ['storage'],
    action: {
      default_title: '__MSG_extName__',
    },
  },
});
