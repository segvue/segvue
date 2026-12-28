import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './extension';

const OUT = 'probe-shots';

async function playTo(page: Page, seconds: number) {
  await page.locator('video').evaluate((v: HTMLVideoElement) => v.play().catch(() => {}));
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(seconds);
}

test('review shots', async ({ openPage, context, extensionId, fixtureOrigin }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const shot = (p: Page, name: string, full = true) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });

  // Player: a healthy HLS stream with tracks, wide light and dark, and phone width.
  for (const [name, width, scheme] of [
    ['player-wide-light', 1400, 'light'],
    ['player-wide-dark', 1400, 'dark'],
    ['player-phone', 390, 'light'],
  ] as const) {
    const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/tracks/master.m3u8`)}`);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await playTo(page, 4);
    await page.locator('.inspection .panel-head button').click();
    await page.waitForTimeout(2500);
    await shot(page, name, true);
    await shot(page, `${name}-top`, false);
    await page.close();
  }

  // Player: a live stream that stops (a problem), DASH stalled MPD.
  for (const [name, path] of [
    ['player-live-stalled', 'stalled.m3u8'],
    ['player-dash-stalled', 'stalled.mpd'],
  ] as const) {
    const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/${path}`)}`);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForTimeout(14_000);
    await shot(page, name, true);
    await shot(page, `${name}-top`, false);
    await page.close();
  }

  // Error states: a missing stream, and one other sites can't read.
  for (const [name, path] of [
    ['player-404', 'nothing/here.m3u8'],
    ['player-nocors', 'nocors/hls/master.m3u8'],
  ] as const) {
    const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/${path}`)}`);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForTimeout(8000);
    await shot(page, name, false);
    await page.close();
  }

  // Empty player, popup, about page, compare page.
  for (const [name, path, width] of [
    ['player-empty', 'player.html', 1400],
    ['popup', 'popup.html', 380],
    ['options', 'options.html', 1100],
    ['compare-empty', 'compare.html', 1400],
  ] as const) {
    const page = await openPage(path);
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(800);
    await shot(page, name, true);
    await page.close();
  }

  // DevTools panel with requests fed in, at 1280 and 360, light and dark.
  for (const [name, width, theme] of [
    ['panel-wide', 1280, 'default'],
    ['panel-360', 360, 'default'],
    ['panel-wide-dark', 1280, 'dark'],
  ] as const) {
    const page = await context.newPage();
    if (theme === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript((themeName) => {
      const finished: Array<(e: unknown) => void> = [];
      const noop = { addListener() {}, removeListener() {} };
      const api = {
        inspectedWindow: { tabId: 999_999, eval: (_c: string, cb?: (r: unknown, e: unknown) => void) => cb?.(undefined, { isException: true }) },
        network: {
          getHAR: (cb: (log: { entries: unknown[] }) => void) => cb({ entries: [] }),
          onRequestFinished: { addListener: (fn: (e: unknown) => void) => finished.push(fn), removeListener() {} },
          onNavigated: noop,
        },
        panels: { themeName },
      };
      for (const host of [(globalThis as { chrome?: object }).chrome, (globalThis as { browser?: object }).browser]) {
        if (host) Object.defineProperty(host, 'devtools', { value: api, configurable: true });
      }
      (window as unknown as { __feed: (url: string, mime: string, status: number, wait: number, content: string) => void }).__feed = (url, mime, status, wait, content) => {
        const entry = {
          request: { url, method: 'GET', headers: [] },
          response: { status, headers: [{ name: 'x-cache', value: wait > 200 ? 'MISS' : 'HIT' }, { name: 'server', value: 'cloudfront' }], httpVersion: 'h2', bodySize: 400_000, content: { mimeType: mime, size: 400_000 } },
          startedDateTime: new Date().toISOString(),
          time: wait + 80,
          timings: { blocked: 2, dns: -1, connect: -1, ssl: -1, send: 0, wait, receive: 80 },
          getContent: (cb: (c: string, enc: string) => void) => cb(content, ''),
        };
        for (const fn of finished) fn(entry);
      };
    }, theme);
    await page.goto(`chrome-extension://${extensionId}/devtools-panel.html`);
    await page.setViewportSize({ width, height: 900 });
    const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0', ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `#EXTINF:4,\nseg${i}.ts`)].join('\n');
    await page.evaluate(([u, c]) => (window as never as { __feed: Function }).__feed(u, 'application/vnd.apple.mpegurl', 200, 40, c), [`${fixtureOrigin}/v/720p.m3u8`, playlist]);
    for (let i = 0; i < 8; i++) {
      const wait = i === 3 ? 2600 : i === 5 ? 900 : 60;
      const status = i === 6 ? 404 : 200;
      await page.evaluate(([u, s, w]) => (window as never as { __feed: Function }).__feed(u, 'video/mp2t', s, w, ''), [`${fixtureOrigin}/v/seg${i}.ts`, status, wait] as const);
    }
    await page.waitForTimeout(1200);
    await shot(page, name, true);
    await page.close();
  }
});
