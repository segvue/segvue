import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './extension';

const OUT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', 'store', 'screenshots');
const SIZE = { width: 1280, height: 800 };

async function setLanguage(page: Page, lang: string): Promise<void> {
  await page.evaluate(async (value) => {
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } } };
    await chrome.storage.local.set({ uiLanguage: value });
  }, lang);
}

async function shot(page: Page, lang: string, name: string): Promise<void> {
  mkdirSync(join(OUT, lang), { recursive: true });
  await page.screenshot({ path: join(OUT, lang, `${name}.png`) });
}

for (const lang of ['en', 'ko', 'ja']) {
  test(`store screenshots (${lang})`, async ({ context, extensionId, openPage, fixtureOrigin: local }) => {
    const fixtureOrigin = local.replace('127.0.0.1', process.env.SEGVUE_SHOT_HOST ?? '127.0.0.1');
    const setup = await openPage('options.html');
    await setLanguage(setup, lang);
    await setup.close();

    // 1. The player on a stream with audio, subtitles and an ad break, playing.
    const url = `${fixtureOrigin}/tracks/master.m3u8`;
    const player = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await player.setViewportSize(SIZE);
    await expect(player.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await player.locator('video').evaluate((v: HTMLVideoElement) => {
      v.muted = true;
      return v.play();
    });
    await player.locator('.tracks select').first().selectOption({ index: 1 });
    await player.locator('.tracks select').nth(1).selectOption({ index: 1 });
    // The test stream is 8 seconds long: shoot before its end drains the buffer.
    await player.waitForTimeout(2_500);
    await player.evaluate(() => window.scrollTo(0, 0));
    await shot(player, lang, '1-player');

    // 2. The manifest check, with tracks, ad markers and segments read.
    await player.locator('.inspection .panel-head button').click();
    await expect(player.locator('.inspection table.tracks-table tbody tr')).toHaveCount(3, { timeout: 30_000 });
    await player.evaluate(() => {
      const el = document.querySelector('.inspection');
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70);
    });
    await player.waitForTimeout(500);
    await shot(player, lang, '2-manifest-check');

    // 3. The segment timeline: each request on the media timeline, by quality.
    await player.evaluate(() => window.scrollTo(0, 0));
    await player.locator('#tab-timeline').click();
    await player.waitForTimeout(500);
    await player.evaluate(() => {
      const el = document.getElementById('charts-panel');
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70);
    });
    await player.waitForTimeout(500);
    await shot(player, lang, '3-timeline');
    await player.close();

    // 4. A live stream whose manifest stops: the verdict names the cause before viewers stall.
    const stalled = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/stalled.m3u8`)}`);
    await stalled.setViewportSize(SIZE);
    await expect(stalled.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await stalled.locator('video').evaluate((v: HTMLVideoElement) => {
      v.muted = true;
      return v.play();
    });
    await expect(stalled.locator('.verdict .verdict-headline')).toBeVisible({ timeout: 30_000 });
    await stalled.waitForTimeout(12_000);
    await stalled.evaluate(() => window.scrollTo(0, 0));
    await shot(stalled, lang, '4-live-stopped');
    await stalled.close();

    // 5. The DevTools panel on another site's requests: slow first bytes tied to cache misses.
    const panel = await context.newPage();
    await panel.addInitScript((themeName) => {
      const finished: Array<(e: unknown) => void> = [];
      const noop = { addListener() {}, removeListener() {} };
      const api = {
        inspectedWindow: { tabId: 999_997, eval: (_c: string, cb?: (r: unknown, e: unknown) => void) => cb?.(undefined, { isException: true }) },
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
    }, 'default');
    await panel.setViewportSize(SIZE);
    await panel.goto(`chrome-extension://${extensionId}/devtools-panel.html`);
    type Feed = (u: string, mime: string, status: number, wait: number, content: string) => void;
    const feed = (u: string, mime: string, status: number, wait: number, content = '') =>
      panel.evaluate(([a, b, c, d, e]) => (window as unknown as { __feed: Feed }).__feed(a, b, c, d, e), [u, mime, status, wait, content] as [string, string, number, number, string]);
    const cdn = 'https://cdn.example.com/live';
    const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0', ...Array.from({ length: 12 }, (_, i) => `#EXTINF:4,\nseg${i}.ts`)].join('\n');
    await feed(`${cdn}/720p.m3u8`, 'application/vnd.apple.mpegurl', 200, 40, playlist);
    // The panel reads the playlist's text a moment later; segment lengths (and so headroom) come from it.
    await panel.waitForTimeout(800);
    const waits = [60, 55, 70, 1900, 65, 58, 950, 62, 1200, 60, 66, 59];
    for (let i = 0; i < waits.length; i++) await feed(`${cdn}/seg${i}.ts`, 'video/mp2t', 200, waits[i]!);
    await expect(panel.locator('.verdict .verdict-headline')).toBeVisible({ timeout: 10_000 });
    await panel.waitForTimeout(800);
    await shot(panel, lang, '5-devtools-panel');
  });
}
