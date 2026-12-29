import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { visualizer } from 'rollup-plugin-visualizer';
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
  zip: {
    artifactTemplate: 'segvue-{{version}}-{{browser}}.zip',
  },
  // `pnpm analyze` builds with mode "analyze" and writes stats.html, a map of what each chunk holds.
  vite: (env) => ({
    plugins: [preact(), ...(env.mode === 'analyze' ? [visualizer({ filename: 'stats.html', template: 'treemap', gzipSize: true })] : [])],
  }),
  manifest: {
    name: '__MSG_extName__',
    short_name: '__MSG_extShortName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    homepage_url: 'https://github.com/segvue/segvue',
    // activeTab and scripting: the popup lists the streams of the tab it was opened on (read once, on that click).
    permissions: ['storage', 'contextMenus', 'declarativeNetRequest', 'activeTab', 'scripting', 'webRequest'],
    // Asked for only when needed: all sites when auto-open is turned on,
    // one site at a time when a stream needs it.
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    // The auto-open redirect lands on the player page from a web navigation.
    web_accessible_resources: [{ resources: ['player.html'], matches: ['http://*/*', 'https://*/*'] }],
    action: {
      default_title: '__MSG_extShortName__',
    },
  },
});
