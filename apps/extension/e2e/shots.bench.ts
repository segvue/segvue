import { mkdirSync } from 'node:fs';
import { expect, test } from './extension';

test('timeline shots', async ({ openPage, fixtureOrigin }) => {
  test.setTimeout(120_000);
  mkdirSync('probe-shots', { recursive: true });
  for (const [name, width] of [['wide', 1400], ['phone', 390]] as const) {
    const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/hls/master.m3u8`)}`);
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
    await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(6);
    await page.getByRole('button', { name: /Show steps/ }).click();
    await page.locator('.waterfall').screenshot({ path: `probe-shots/${name}-waterfall.png` });
    await page.getByRole('tab', { name: /Timeline/ }).click();
    await page.locator('.tl-track .tl-cell').first().click();
    await page.waitForTimeout(500);
    await page.locator('.chart-tabs').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `probe-shots/${name}-timeline.png`, fullPage: false });
    await page.locator('.timeline').screenshot({ path: `probe-shots/${name}-timeline-panel.png` });
    await page.close();
  }
});
