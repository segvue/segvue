import { expect, test } from './extension';

test.describe('SegVue in Chromium', () => {
  test('plays a local HLS stream and shows its measurements', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/hls/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);

    // The status pill shows once segments arrive and playback starts.
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.summary-panel')).toBeVisible();
    await expect(page.locator('.summary-panel .guide')).toBeVisible();
    // Export is one button that opens a list of three files.
    await page.locator('.summary-panel .menu > button').click();
    await expect(page.locator('.menu-list [role=menuitem]')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(page.locator('.menu-list')).toHaveCount(0);
    // The ladder from the master playlist, with its frame rate column.
    await expect(page.locator('.ladder table')).toContainText('320×180');
    await expect(page.locator('.chart canvas').first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('checks the master playlist', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/hls/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await page.locator('.inspection .panel-head button').click();
    // The variant table lists the one rendition from the master playlist.
    await expect(page.locator('.inspection table').first()).toContainText('320×180', { timeout: 20_000 });
    // The first two segments were downloaded and read: MPEG-TS, H.264 and AAC, each opening on a keyframe.
    const segments = page.locator('.inspection table.segments tbody tr');
    await expect(segments).toHaveCount(2);
    await expect(segments.first()).toContainText('TS');
    await expect(segments.first()).toContainText('avc, mp4a');
    await expect(page.locator('.inspection table.segments tr.warn')).toHaveCount(0);
    // The fixtures allow other sites, so the cross-origin probe finds nothing.
    await expect(page.locator('.inspection .finding', { hasText: 'CORS' })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('plays a DASH stream and reads its segments', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/dash/manifest.mpd`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    const log: string[] = [];
    page.on('console', (m) => log.push(`console.${m.type()}: ${m.text()}`));
    page.on('requestfailed', (r) => log.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
    page.on('response', (r) => log.push(`${r.status()} ${r.url()}`));
    try {
      await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    } catch (err) {
      const text = await page.locator('body').innerText().catch(() => '');
      const types = await page.evaluate(() =>
        ['video/mp4; codecs="vp09.00.10.08"', 'audio/mp4; codecs="opus"', 'video/mp4; codecs="avc1.42c00b"', 'audio/mp4; codecs="mp4a.40.2"'].map((t) => `${t}=${MediaSource.isTypeSupported(t)}`),
      );
      throw new Error(`${String(err)}\n--- page ---\n${text.slice(0, 1500)}\n--- types ---\n${types.join('\n')}\n--- log ---\n${log.slice(0, 60).join('\n')}`);
    }
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection table').first()).toContainText('160×90', { timeout: 20_000 });
    // The first two segments of the video and the audio representation, fragmented MP4, none flagged.
    // VP9 and Opus, since the test browser (Chromium) has no H.264 or AAC decoder for dash.js to pick.
    const segments = page.locator('.inspection table.segments tbody tr');
    await expect(segments).toHaveCount(4);
    await expect(segments.first()).toContainText('fMP4');
    await expect(segments.first()).toContainText('vp9');
    await expect(segments.nth(2)).toContainText('opus');
    await expect(page.locator('.inspection table.segments tr.warn')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('flags a stream that other sites cannot read', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/nocors/hls/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    // Without site access the player itself is refused and offers to ask for it...
    await expect(page.locator('.access button.primary')).toBeVisible({ timeout: 30_000 });
    // ...and the check panel says why, without running the manifest check. Playlists and
    // segments are probed only once the player loads them, which needs the site access.
    await expect(page.locator('.inspection .finding', { hasText: 'CORS' })).toHaveCount(1, { timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  });

  test('sends request headers the stream needs', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const page = await openPage('player.html');
    await page.locator('.urlbar .request-toggle').click();
    await page.locator('.request-headers textarea').fill('X-SegVue-Key: test');
    await page.locator('.urlbar input[type=url]').fill(`${fixtureOrigin}/auth/hls/master.m3u8`);
    await page.locator('.urlbar button[type=submit]').click();
    // Every playlist and segment request carries the header, so playback starts.
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.urlbar .request-toggle .count')).toHaveText('1');
    expect(pageErrors).toEqual([]);
  });

  test('keeps the chosen language in step across pages', async ({ openPage, pageErrors }) => {
    const about = await openPage('options.html');
    await about.locator('.lang-menu select').selectOption('en');
    await expect(about.locator('html')).toHaveAttribute('lang', 'en');

    const popup = await openPage('popup.html');
    await expect(popup.locator('html')).toHaveAttribute('lang', 'en');
    await popup.locator('.lang-menu select').selectOption('ja');
    // The about page follows a change made in the popup without reloading.
    await expect(about.locator('html')).toHaveAttribute('lang', 'ja');
    expect(pageErrors).toEqual([]);
  });
});
