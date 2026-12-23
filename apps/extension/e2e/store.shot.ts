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
  test(`store screenshots (${lang})`, async ({ openPage, fixtureOrigin: local }) => {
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

    // 3. The event log: track switches, the ad break, segments.
    await player.evaluate(() => {
      const el = document.querySelector('table.log');
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 160);
    });
    await player.waitForTimeout(500);
    await shot(player, lang, '3-event-log');
    await player.close();

    // 4. A DRM stream with its license server.
    const drm = await openPage('player.html');
    await drm.setViewportSize(SIZE);
    await drm.locator('.urlbar .request-toggle').click();
    await drm.locator('.license-system select').selectOption('clearkey');
    await drm.locator('.request-options input.license-url').fill(`${fixtureOrigin}/license`);
    await drm.locator('.request-options .request-headers textarea').nth(1).fill('X-License-Token: test');
    await drm.locator('.urlbar input[type=url]').fill(`${fixtureOrigin}/drm/manifest.mpd`);
    await drm.locator('.urlbar button[type=submit]').click();
    await expect(drm.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await drm.locator('video').evaluate((v: HTMLVideoElement) => {
      v.muted = true;
      return v.play();
    });
    await drm.waitForTimeout(4_000);
    await drm.evaluate(() => window.scrollTo(0, 0));
    await shot(drm, lang, '4-drm');
    await drm.close();

    // 5. Two saved sessions side by side.
    for (const stream of ['hls/master.m3u8', 'tracks/master.m3u8']) {
      const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/${stream}`)}`);
      await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
      await page.locator('video').evaluate((v: HTMLVideoElement) => {
        v.muted = true;
        return v.play();
      });
      await page.waitForTimeout(4_000);
      await page.locator('.summary-panel .save-session').click();
      await page.waitForTimeout(500);
      await page.close();
    }
    const compare = await openPage('compare.html');
    await compare.setViewportSize(SIZE);
    await expect(compare.locator('table.compare tbody tr').first()).toBeVisible();
    await shot(compare, lang, '5-compare');
  });
}
