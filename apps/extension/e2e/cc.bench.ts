import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './extension';

/** Which text tracks a real stream with CEA-608 captions gets, and which stay shown after Subtitles: Off. */
const STREAMS = [
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8',
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/bipbop_4x3_variant.m3u8',
];

const snapshot = (page: Page) =>
  page.locator('video').evaluate((v: HTMLVideoElement) =>
    Array.from(v.textTracks).map((t) => ({
      kind: t.kind,
      label: t.label,
      lang: t.language,
      mode: t.mode,
      cues: t.cues?.length ?? null,
      active: Array.from(t.activeCues ?? []).map((c) => (c as VTTCue).text),
    })),
  );

const results: unknown[] = [];
test.afterAll(() => writeFileSync('cc-results.json', JSON.stringify(results, null, 2)));

for (const url of STREAMS) {
  test(`text tracks of ${url}`, async ({ openPage }) => {
    test.setTimeout(120_000);
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
    await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 }).toBeGreaterThan(8);
    const menus = await page.locator('.tracks select').evaluateAll((all) => all.map((s) => Array.from((s as HTMLSelectElement).options).map((o) => o.textContent)));
    const before = await snapshot(page);
    const subtitles = page.locator('.tracks select').last();
    const after: Record<string, unknown> = {};
    if ((await subtitles.count()) > 0) {
      const cc = await subtitles.locator('option', { hasText: '·' }).first().getAttribute('value');
      if (cc) {
        await subtitles.selectOption(cc);
        await page.waitForTimeout(4000);
        after.cc = await snapshot(page);
      }
      await subtitles.selectOption('-1');
      await page.waitForTimeout(8000);
      after.off = await snapshot(page);
      after.menuValue = await subtitles.inputValue();
    }
    results.push({ url, menus, before, after });
    console.log(JSON.stringify({ url, menus, before, after }));
  });
}
