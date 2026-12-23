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
  test(`store screenshots (${lang})`, async ({ openPage, fixtureOrigin }) => {
    const setup = await openPage('options.html');
    await setLanguage(setup, lang);
    await setup.close();

    // 1. The player on a stream with audio, subtitles and an ad break, after a few segments.
    const url = `${fixtureOrigin}/tracks/master.m3u8`;
    const player = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await player.setViewportSize(SIZE);
    await expect(player.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await player.locator('.tracks select').nth(1).selectOption({ index: 1 });
    await player.waitForTimeout(8_000);
    await player.evaluate(() => window.scrollTo(0, 0));
    await shot(player, lang, '1-player');

    // 2. The summary with the stream diagnosis.
    await player.locator('.summary-panel').scrollIntoViewIfNeeded();
    await player.evaluate(() => document.querySelector('.summary-panel')?.scrollIntoView({ block: 'start' }));
    await shot(player, lang, '2-summary');

    // 3. Charts and the event log.
    await player.evaluate(() => document.querySelector('.chart')?.scrollIntoView({ block: 'start' }));
    await player.waitForTimeout(500);
    await shot(player, lang, '3-charts');

    // 4. The manifest check, with tracks and segments read.
    await player.locator('.inspection .panel-head button').click();
    await expect(player.locator('.inspection table.tracks-table tbody tr')).toHaveCount(3, { timeout: 30_000 });
    await player.evaluate(() => document.querySelector('.inspection')?.scrollIntoView({ block: 'start' }));
    await player.waitForTimeout(500);
    await shot(player, lang, '4-manifest-check');

    // 5. Two saved sessions side by side.
    for (const stream of ['hls/master.m3u8', 'tracks/master.m3u8']) {
      const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/${stream}`)}`);
      await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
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
