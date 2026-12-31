import { pageStreams } from '@segvue/core';
import { scanPage } from '../src/lib/page-scan';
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
    // The verdict comes first, with what the viewer got under it.
    await expect(page.locator('.verdict .verdict-headline')).not.toBeEmpty();
    await expect(page.locator('.kpis .kpi')).toHaveCount(4);
    // Every figure is folded under the verdict until asked for.
    await expect(page.locator('.summary-panel details.all-figures')).not.toHaveAttribute('open', '');
    // At phone width nothing pushes the page wider than the screen.
    await page.setViewportSize({ width: 390, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(pageErrors).toEqual([]);
  });

  test('tells a missing stream apart from a blocked one', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/nothing/here.m3u8`)}`);
    // The server answered 404: the verdict says the file isn't there, and doesn't ask for site access.
    await expect(page.locator('.verdict .verdict-headline')).toContainText('404', { timeout: 30_000 });
    await expect(page.locator('.verdict')).toContainText("isn't at this address");
    await expect(page.locator('.access')).toHaveCount(0);
    // Nothing was measured, so the empty figures and charts stay out of the way.
    await expect(page.locator('.summary-panel')).toHaveCount(0);
    await expect(page.locator('#charts-panel')).toBeHidden();
    // The report copies as text for a ticket: where it was observed, the address, the verdict, and no score.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy report' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('SegVue report');
    expect(copied).toContain("Observed in: SegVue's own player");
    expect(copied).toContain('404');
    expect(copied).toContain('/nothing/here.m3u8');
    expect(copied).toContain('No overall score');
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
    // Segment downloads have to reach the measurements: the pill shows once the first one is counted.
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection table').first()).toContainText('160×90', { timeout: 20_000 });
    // The first two segments of the video and the audio representation, fragmented MP4, none flagged.
    // This stream is VP9 and Opus; the core tests cover H.264 and AAC.
    const segments = page.locator('.inspection table.segments tbody tr');
    await expect(segments).toHaveCount(4);
    await expect(segments.first()).toContainText('fMP4');
    await expect(segments.first()).toContainText('vp9');
    await expect(segments.nth(2)).toContainText('opus');
    await expect(page.locator('.inspection table.segments tr.warn')).toHaveCount(0);
    // The MPD is timed and there are no playlist steps; both media types have a first segment.
    await page.getByRole('button', { name: /Show steps/ }).click();
    const steps = page.locator('.waterfall .wf-row:not(.wf-axis)');
    await expect(page.locator('.waterfall .wf-manifest')).toHaveCount(1);
    await expect(steps.filter({ hasText: 'Media playlist' })).toHaveCount(0);
    await expect(steps.filter({ hasText: 'First audio segment' })).toHaveCount(1);
    // The timeline has a video and an audio row, with the segment numbers dash.js gives.
    await page.getByRole('tab', { name: /Timeline/ }).click();
    await page.getByRole('button', { name: 'All' }).click();
    const cells = page.locator('.tl-track .tl-cell.tl-ok');
    await expect.poll(() => cells.count(), { timeout: 15_000 }).toBeGreaterThan(2);
    await expect(page.locator('.tl-row .tl-name').filter({ hasText: 'Audio' })).toHaveCount(1);
    await cells.first().click();
    await expect(page.locator('.tl-detail')).toContainText('segment #');
    await expect(page.locator('.tl-detail .tl-url')).toContainText('.m4s');
    expect(pageErrors).toEqual([]);
  });

  test('plays a ClearKey stream with a license server', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const page = await openPage('player.html');
    // Before any stream, the chart panel says when charts come instead of drawing empty axes.
    await expect(page.locator('.chart-empty')).toHaveText('Charts appear once the stream starts playing.');
    await expect(page.locator('.charts')).toHaveCount(0);
    await page.locator('.urlbar .request-toggle').click();
    await page.locator('.license-system select').selectOption('clearkey');
    await page.locator('.request-options input.license-url').fill(`${fixtureOrigin}/license`);
    await page.locator('.request-options .request-headers textarea').nth(1).fill('X-License-Token: test');
    await page.locator('.urlbar input[type=url]').fill(`${fixtureOrigin}/drm/manifest.mpd`);
    await page.locator('.urlbar button[type=submit]').click();
    // The license answer unlocks the key, so segments decrypt and playback starts.
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.status .pill.accent', { hasText: 'ClearKey' })).toBeVisible();
    await expect(page.locator('.log .pill', { hasText: /^License$/ }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.log .pill', { hasText: 'License failed' })).toHaveCount(0);
    // The manifest check names the DRM and finds the init segment's key ID matching the MPD.
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection .finding', { hasText: 'DRM: ClearKey' })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.inspection .finding', { hasText: 'key ID' })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('switches audio and subtitle tracks and sees the ad break', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/tracks/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    // Two audio tracks and one subtitle track from EXT-X-MEDIA, in menus under the video.
    const audio = page.locator('.tracks select').first();
    await expect(audio.locator('option')).toHaveCount(2);
    await audio.selectOption({ label: 'Korean (ko)' });
    const subtitles = page.locator('.tracks select').nth(1);
    await subtitles.selectOption({ label: 'English (en)' });
    await expect
      .poll(() => page.evaluate(() => [...(document.querySelector('video')?.textTracks ?? [])].some((track) => track.mode === 'showing')), { timeout: 15_000 })
      .toBe(true);
    // The audio change and the EXT-X-DATERANGE ad break are in the event log.
    await expect(page.locator('table.log')).toContainText('Korean', { timeout: 15_000 });
    await expect(page.locator('table.log')).toContainText('DATERANGE');
    // The manifest check lists the three tracks and reads the WebVTT segment without a finding.
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection table.tracks-table tbody tr')).toHaveCount(3, { timeout: 20_000 });
    await expect(page.locator('.inspection .finding.warning, .inspection .finding.error')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('switches DASH audio and subtitle tracks and times the subtitle change', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/dash-tracks/manifest.mpd`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    // Two audio adaptation sets and a WebVTT file, in the menus under the video.
    const audio = page.locator('.tracks select').first();
    await expect(audio.locator('option')).toHaveCount(2, { timeout: 15_000 });
    await audio.selectOption({ label: 'Korean (ko)' });
    await expect(page.locator('table.log')).toContainText('Korean', { timeout: 15_000 });
    const subtitles = page.locator('.tracks select').nth(1);
    await subtitles.selectOption({ label: 'English subtitles (en)' });
    await expect
      .poll(() => page.evaluate(() => [...(document.querySelector('video')?.textTracks ?? [])].some((track) => track.mode === 'showing' && (track.cues?.length ?? 0) > 0)), { timeout: 15_000 })
      .toBe(true);
    // The subtitle change is logged once the text that shows has its cues.
    await expect(page.locator('table.log')).toContainText('English subtitles', { timeout: 15_000 });
    // Off hides it again.
    await subtitles.selectOption({ index: 0 });
    await expect.poll(() => page.evaluate(() => [...(document.querySelector('video')?.textTracks ?? [])].some((track) => track.mode === 'showing'))).toBe(false);
    // The manifest check lists the three tracks without a finding.
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection table.tracks-table tbody tr')).toHaveCount(3, { timeout: 20_000 });
    await expect(page.locator('.inspection .finding.warning, .inspection .finding.error')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('lists captions inside the video in the subtitle menu and turns them off', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/tracks/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    // hls.js draws CEA-608 captions in a text track of its own; one added here stands in for it.
    await page.evaluate(() => {
      const track = document.querySelector('video')!.addTextTrack('captions', 'CC test', 'en');
      track.mode = 'hidden';
    });
    const modes = () =>
      page.evaluate(() => Object.fromEntries([...(document.querySelector('video')?.textTracks ?? [])].filter((t) => t.kind !== 'metadata').map((t) => [t.label, t.mode])));
    const subtitles = page.locator('.tracks select').nth(1);
    await expect(subtitles.locator('option', { hasText: 'CC test (en) · Captions' })).toHaveCount(1);
    await subtitles.selectOption({ label: 'CC test (en) · Captions' });
    await expect.poll(modes).toMatchObject({ 'CC test': 'showing' });
    // Off turns the captions off too.
    await subtitles.selectOption({ label: 'Off' });
    await expect.poll(modes).toMatchObject({ 'CC test': 'hidden' });
    await expect(subtitles).toHaveValue('-1');
    // A subtitle wins over captions that come on beside it.
    await subtitles.selectOption({ label: 'English (en)' });
    await expect.poll(modes, { timeout: 15_000 }).toMatchObject({ English: 'showing' });
    await page.evaluate(() => {
      const track = [...document.querySelector('video')!.textTracks].find((t) => t.label === 'CC test')!;
      track.mode = 'showing';
    });
    await expect.poll(modes).toMatchObject({ English: 'showing', 'CC test': 'hidden' });
    expect(pageErrors).toEqual([]);
  });

  test('draws the segment timeline and the steps to the first frame', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/hls/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
    await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(1);
    // The manifest check samples the first segments, which the timeline then marks as checked.
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection table.segments tbody tr')).toHaveCount(2, { timeout: 20_000 });

    // The start-up figure opens the steps to the first frame.
    await page.getByRole('button', { name: /Show steps/ }).click();
    const steps = page.locator('.waterfall .wf-row:not(.wf-axis)');
    await expect(steps.filter({ hasText: 'Manifest' })).toHaveCount(1);
    await expect(page.locator('.waterfall .wf-manifest')).toHaveCount(1);
    await expect(page.locator('.waterfall .wf-firstFrame')).toHaveCount(1);
    await expect(steps.filter({ hasText: 'License' })).toContainText('Not used');

    // The timeline tab: segments on the media timeline, the sampled ones checked, a record for the one picked.
    await page.getByRole('tab', { name: /Timeline/ }).click();
    const cells = page.locator('.tl-track .tl-cell.tl-ok');
    await expect.poll(() => cells.count(), { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(page.locator('.tl-track .tl-checked')).not.toHaveCount(0);
    await page.getByRole('button', { name: '2 min' }).click();
    await cells.first().click();
    await expect(page.locator('.tl-detail')).toContainText('segment #');
    await expect(page.locator('.tl-detail .tl-url')).toContainText('.ts');
    // The visible range exports as CSV.
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export visible range' }).click();
    expect((await download).suggestedFilename()).toContain('timeline.csv');
    // Back to the charts.
    await page.getByRole('tab', { name: /Charts/ }).click();
    await expect(page.locator('.chart canvas').first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('saves sessions and compares them', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/hls/master.m3u8`;
    for (let i = 0; i < 2; i += 1) {
      const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
      await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
      await page.locator('.summary-panel .save-session').click();
      // Saving turns the button into a done state; the label is in the page's language.
      await expect(page.locator('.summary-panel .save-session')).toBeEnabled();
      await expect
        .poll(() =>
          page.evaluate(async () => {
            const { chrome } = globalThis as unknown as { chrome: { storage: { local: { get(key: null): Promise<Record<string, unknown>> } } } };
            return Object.keys(await chrome.storage.local.get(null)).filter((key) => key.startsWith('savedSession:')).length;
          }),
        )
        .toBe(i + 1);
      expect(pageErrors).toEqual([]);
      await page.close();
    }
    const page = await openPage('compare.html');
    await expect(page.locator('table.saved-list tbody tr')).toHaveCount(2);
    // The two newest are picked at the start, side by side.
    await expect(page.locator('table.compare thead th')).toHaveCount(3);
    await expect(page.locator('table.compare tbody tr').first()).toBeVisible();
    // Best and worst are only relative, so they are named, not painted red or green.
    const ranked = page.locator('table.compare td.worst').first();
    if (await ranked.count()) {
      await expect(ranked.locator('.rank')).toHaveText('worst');
      const [cell, text] = await ranked.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el.closest('table')!).color]);
      expect(cell).toBe(text);
    }
    // Taking one out leaves one column.
    await page.locator('table.saved-list input[type=checkbox]').first().uncheck();
    await expect(page.locator('table.compare thead th')).toHaveCount(2);
    expect(pageErrors).toEqual([]);
  });

  test('sends CMCD with each request', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const page = await openPage('player.html');
    const sent: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(fixtureOrigin)) sent.push(r.url());
    });
    await page.locator('.urlbar .request-toggle').click();
    await page.locator('.cmcd-mode select').selectOption('query');
    await page.locator('.urlbar input[type=url]').fill(`${fixtureOrigin}/hls/master.m3u8`);
    await page.locator('.urlbar button[type=submit]').click();
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.status .pill.accent', { hasText: 'CMCD' })).toBeVisible();
    // Segment requests carry the CMCD query parameter with an object type and a session id.
    const segment = sent.find((u) => u.includes('.ts') && u.includes('CMCD='));
    expect(segment).toBeTruthy();
    expect(decodeURIComponent(segment ?? '')).toMatch(/ot=(v|av)/);
    expect(decodeURIComponent(segment ?? '')).toMatch(/sid="/);
    expect(pageErrors).toEqual([]);
  });

  test('flags a stream that other sites cannot read', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/nocors/hls/master.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    // Without site access the player itself is refused and offers to ask for it...
    await expect(page.locator('.access button.primary')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.verdict .verdict-headline')).toContainText('No answer came back');
    // ...and the check panel says why, without running the manifest check. Playlists and
    // segments are probed only once the player loads them, which needs the site access.
    await expect(page.locator('.inspection .finding', { hasText: 'CORS' })).toHaveCount(1, { timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  });

  test('tells CMCD headers apart from a CORS block', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const page = await openPage('player.html');
    await page.locator('.urlbar .request-toggle').click();
    await page.locator('.cmcd-mode select').selectOption('header');
    await page.locator('.urlbar input[type=url]').fill(`${fixtureOrigin}/nocmcd/hls/master.m3u8`);
    await page.locator('.urlbar button[type=submit]').click();
    // The player page has no site access here, so it is held to CORS too and the CMCD headers stop it;
    // the manifest is probed at the start all the same.
    // This server allows the stream to other sites but not the CMCD headers: one finding that says so, no CORS block.
    await expect(page.locator('.inspection .finding', { hasText: 'CMCD-Session' })).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator('.inspection .finding', { hasText: 'CORS' })).toHaveCount(0);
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

  test('plays an AES-128 stream and checks its key', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/aes/media.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    // The key download is timed and logged once.
    await expect(page.locator('.summary-panel')).toContainText('AES key', { timeout: 20_000 });
    await expect(page.locator('table.log')).toContainText('Key loaded');
    // The manifest check downloads the key and decrypts segments to read them.
    await page.locator('.inspection .panel-head button').click();
    await expect(page.locator('.inspection .finding', { hasText: 'AES-128: 1 key files downloaded' })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.inspection')).not.toContainText("couldn't be decrypted");
    expect(pageErrors).toEqual([]);
  });

  test('tells a refused token apart and carries it when asked', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/token/aes/media.m3u8?token=ok`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    // The key and segments are relative, so they lose the token and the server refuses them.
    await expect(page.locator('table.log')).toContainText('Access refused', { timeout: 30_000 });
    // With the option on, the token goes along to every request on the same host.
    await page.locator('.urlbar .request-toggle').click();
    await page.locator('.request-cookies', { hasText: 'query (token)' }).locator('input').check();
    await page.locator('.urlbar button[type=submit]').click();
    await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
    expect(pageErrors).toEqual([]);
  });

  test('notices a live playlist that stops bringing new segments', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/stalled.m3u8`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('table.log')).toContainText('Live manifest stopped', { timeout: 30_000 });
    // The verdict reads it as one finding and points at the packager or origin.
    await expect(page.locator('.verdict .verdict-headline')).toContainText('brought no new segment');
    await expect(page.locator('.verdict .suspects')).toContainText('encoder or packager');
    await expect(page.locator('table.log')).toContainText('no segment after 3');
    expect(pageErrors).toEqual([]);
  });

  test('notices a live MPD that stops bringing new segments, and times the DASH manifest', async ({ openPage, fixtureOrigin, pageErrors }) => {
    const url = `${fixtureOrigin}/stalled.mpd`;
    const page = await openPage(`player.html?url=${encodeURIComponent(url)}`);
    await expect(page.locator('table.log')).toContainText('Live manifest stopped', { timeout: 30_000 });
    await expect(page.locator('table.log')).toContainText('no segment after 3');
    // The start-up figure's "Show steps" sits on its own line under the value, and its name isn't squeezed.
    const startup = page.locator('#kpi-startup');
    const value = await startup.locator('.metric-value, .stat-line-value').boundingBox();
    const action = await startup.getByRole('button', { name: 'Show steps' }).boundingBox();
    const name = await startup.locator('dt').boundingBox();
    expect(value && action && action.y >= value.y + value.height - 1).toBe(true);
    expect(name && name.height < 48 && name.width > 40).toBe(true);
    // The start-up steps time the MPD and have no playlist step, since DASH has none.
    await page.getByRole('button', { name: 'Show steps' }).click();
    const steps = page.locator('#startup-steps');
    await expect(steps.locator('.wf-manifest')).toBeVisible();
    await expect(steps).not.toContainText('Not measured', { timeout: 10_000 });
    await expect(steps).not.toContainText('Media playlist');
    expect(pageErrors).toEqual([]);
  });

  test('ties slow first bytes to cache misses in the DevTools panel, and filters the requests', async ({ context, extensionId, fixtureOrigin }) => {
    const page = await context.newPage();
    await page.addInitScript(() => {
      const finished: Array<(e: unknown) => void> = [];
      const noop = { addListener() {}, removeListener() {} };
      const api = {
        inspectedWindow: { tabId: 999_998, eval: (_c: string, cb?: (r: unknown, e: unknown) => void) => cb?.(undefined, { isException: true }) },
        network: {
          getHAR: (cb: (log: { entries: unknown[] }) => void) => cb({ entries: [] }),
          onRequestFinished: { addListener: (fn: (e: unknown) => void) => finished.push(fn), removeListener() {} },
          onNavigated: noop,
        },
        panels: { themeName: 'default' },
      };
      for (const host of [(globalThis as { chrome?: object }).chrome, (globalThis as { browser?: object }).browser]) {
        if (host) Object.defineProperty(host, 'devtools', { value: api, configurable: true });
      }
      (window as unknown as { __listening: () => boolean }).__listening = () => finished.length > 0;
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
    });
    await page.goto(`chrome-extension://${extensionId}/devtools-panel.html`);
    // The panel starts listening once its language has loaded: feed requests only after that, or the first is lost.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __listening: () => boolean }).__listening())).toBe(true);
    type Feed = (u: string, mime: string, status: number, wait: number, content: string) => void;
    const feed = (u: string, mime: string, status: number, wait: number, content = '') =>
      page.evaluate(([a, b, c, d, e]) => (window as unknown as { __feed: Feed }).__feed(a, b, c, d, e), [u, mime, status, wait, content] as [string, string, number, number, string]);
    const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0', ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `#EXTINF:4,\nseg${i}.ts`)].join('\n');
    await feed(`${fixtureOrigin}/v/720p.m3u8`, 'application/vnd.apple.mpegurl', 200, 40, playlist);
    for (let i = 0; i < 8; i++) await feed(`${fixtureOrigin}/v/seg${i}.ts`, 'video/mp2t', i === 6 ? 404 : 200, i === 3 ? 2600 : i === 5 ? 900 : 60);

    // One finding names the cause: misses are slow, hits are fast, so the line is fine.
    await expect(page.locator('.verdict .verdict-headline')).toHaveText('Slow first bytes come from CDN cache misses.', { timeout: 10_000 });
    await expect(page.locator('.verdict .cleared')).toContainText('network');
    await expect(page.locator('.verdict')).toContainText('The slowest request (2.6 sec) was a miss too');
    // The failed segment is a finding of its own, under the first.
    await expect(page.locator('.verdict-other')).toContainText('404');
    // The verdict's button filters the list to the misses; the chips switch back.
    await page.getByRole('button', { name: 'Show misses only' }).click();
    await expect(page.locator('table.requests tbody tr.row')).toHaveCount(2);
    await page.locator('.filter-chips .chip', { hasText: 'Failed' }).click();
    await expect(page.locator('table.requests tbody tr.row')).toHaveCount(1);
    await page.locator('.filter-chips .chip', { hasText: 'All' }).click();
    await expect(page.locator('table.requests tbody tr.row')).toHaveCount(8);
    // Docked narrow, the figures go two to a row and nothing runs past the edge.
    await page.setViewportSize({ width: 360, height: 800 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const [a, b] = await page.locator('.kpis .kpi').evaluateAll((els) => els.slice(0, 2).map((el) => el.getBoundingClientRect().top));
    expect(a).toBe(b);
  });

  test('keeps request URLs readable in a narrow DevTools panel', async ({ context, extensionId, fixtureOrigin }) => {
    // The panel page runs as an ordinary extension page with the devtools API stubbed; finished requests are fed in.
    const page = await context.newPage();
    await page.addInitScript(() => {
      const finished: Array<(e: unknown) => void> = [];
      const noop = { addListener() {}, removeListener() {} };
      const api = {
        inspectedWindow: { tabId: 999_999, eval: (_c: string, cb?: (r: unknown, e: unknown) => void) => cb?.(undefined, { isException: true }) },
        network: {
          getHAR: (cb: (log: { entries: unknown[] }) => void) => cb({ entries: [] }),
          onRequestFinished: { addListener: (fn: (e: unknown) => void) => finished.push(fn), removeListener() {} },
          onNavigated: noop,
        },
        panels: { themeName: 'default' },
      };
      for (const host of [(globalThis as { chrome?: object }).chrome, (globalThis as { browser?: object }).browser]) {
        if (host) Object.defineProperty(host, 'devtools', { value: api, configurable: true });
      }
      (window as unknown as { __listening: () => boolean }).__listening = () => finished.length > 0;
      (window as unknown as { __feed: (url: string) => void }).__feed = (url) => {
        const entry = {
          request: { url, method: 'GET', headers: [] },
          response: { status: 200, headers: [], httpVersion: 'http/1.1', bodySize: 200_000, content: { mimeType: 'video/mp2t', size: 200_000 } },
          startedDateTime: new Date().toISOString(),
          time: 120,
          timings: { blocked: 0, dns: -1, connect: -1, ssl: -1, send: 0, wait: 60, receive: 60 },
          getContent: (cb: (c: string, enc: string) => void) => cb('', ''),
        };
        for (const fn of finished) fn(entry);
      };
    });
    await page.goto(`chrome-extension://${extensionId}/devtools-panel.html`);
    // The panel starts listening once its language has loaded: feed requests only after that, or the first is lost.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __listening: () => boolean }).__listening())).toBe(true);
    for (let i = 0; i < 3; i++) await page.evaluate((u) => (window as unknown as { __feed: (url: string) => void }).__feed(u), `${fixtureOrigin}/hls/v0/seg${i}.ts`);
    await expect(page.locator('table.requests tbody tr.row')).toHaveCount(3, { timeout: 10_000 });
    for (const width of [1280, 600, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(300);
      const urlWidth = await page.locator('table.requests tbody tr.row td.url').first().evaluate((td) => td.getBoundingClientRect().width);
      expect(urlWidth, `URL column at ${width}px`).toBeGreaterThanOrEqual(200);
    }
  });

  test('keeps the chosen theme in step across pages', async ({ openPage, pageErrors }) => {
    const about = await openPage('options.html');
    const player = await openPage('player.html');
    // The test browser's system theme is light.
    await expect(player.locator('html')).toHaveAttribute('data-theme', 'light');
    await about.locator('.setting-select select').selectOption('dark');
    await expect(about.locator('html')).toHaveAttribute('data-theme', 'dark');
    // An open page follows without reloading, and a page opened later starts dark.
    await expect(player.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(() => player.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(23, 25, 29)');
    const popup = await openPage('popup.html');
    await expect(popup.locator('html')).toHaveAttribute('data-theme', 'dark');
    // The popup's two links keep a gap between them.
    const links = popup.locator('.popup-footer a');
    await expect(links).toHaveCount(2);
    const [first, second] = [await links.nth(0).boundingBox(), await links.nth(1).boundingBox()];
    expect(first && second && (second.x >= first.x + first.width + 8 || second.y >= first.y + first.height)).toBe(true);
    // Back to the system's theme.
    await about.locator('.setting-select select').selectOption('system');
    await expect(player.locator('html')).toHaveAttribute('data-theme', 'light');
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

  test('finds the playlist of a page that plays through MSE', async ({ context, fixtureOrigin, openPage }) => {
    // The same scan the popup injects, run in a page whose video plays from a blob: address.
    const site = await context.newPage();
    await site.goto(`${fixtureOrigin}/page/mse.html`);
    await expect(site).toHaveTitle('loaded');
    const found = pageStreams([await site.evaluate(scanPage)]);
    expect(found.mseVideos).toBe(1);
    expect(found.streams.filter((s) => !s.under).map((s) => s.url)).toEqual([`${fixtureOrigin}/hls/master.m3u8`]);

    // Opened as a tab of its own, the popup's active tab is an extension page, which it can't read.
    const popup = await openPage('popup.html');
    await expect(popup.locator('.page-streams')).toContainText("This page can't be read");
  });

  test.describe('with the test site granted', () => {
    test.use({ hostAccess: true });

    test("watches a site's own player and marks a stall on the toolbar badge", async ({ context, fixtureOrigin, openPage }) => {
      const site = await context.newPage();
      await site.goto(`${fixtureOrigin}/page/watch.html`);
      await expect(site).toHaveTitle('ready', { timeout: 15_000 });
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      type Chrome = {
        tabs: { query(q: object): Promise<Array<{ id?: number; url?: string }>>; sendMessage(id: number, m: object, o: object): Promise<unknown> };
        scripting: { executeScript(o: { target: { tabId: number }; files: string[] }): Promise<unknown> };
        action: { getBadgeText(o: { tabId: number }): Promise<string> };
      };
      // What the popup does on opening, which a test can't click: inject the watch into the tab.
      const tabId = await worker.evaluate(async (url) => {
        const { chrome } = globalThis as unknown as { chrome: Chrome };
        const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
        await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, files: ['page-watch.js'] });
        return tab!.id!;
      }, site.url());
      const read = () =>
        worker.evaluate(async (id) => {
          const { chrome } = globalThis as unknown as { chrome: Chrome };
          // What the page's watch holds, as the popup asks it.
          const status = (await chrome.tabs.sendMessage(id, { type: 'segvue:watchStatus' }, { frameId: 0 })) as { report: { video: boolean; state: string; findings: Array<{ id: string }>; figures: { stallCount: number } | null } | null } | undefined;
          return { report: status?.report ?? undefined, badge: await chrome.action.getBadgeText({ tabId: id }) };
        }, tabId);
      await expect.poll(async () => (await read()).report?.video, { timeout: 10_000 }).toBe(true);

      await site.evaluate(() => (window as unknown as { start(): Promise<void> }).start());
      // The first half of the recording plays out and the buffer runs dry.
      await expect(site).toHaveTitle('stalled', { timeout: 15_000 });
      await site.waitForTimeout(2000);
      await site.evaluate(() => (window as unknown as { resume(): Promise<void> }).resume());
      await expect(site).toHaveTitle('playing', { timeout: 10_000 });

      await expect.poll(async () => (await read()).report?.findings.map((f) => f.id), { timeout: 10_000 }).toContain('rebuffering');
      const { report, badge } = await read();
      expect(report?.figures?.stallCount).toBeGreaterThanOrEqual(1);
      expect(badge).toBe('!');

      // The popup's Copy report: the page's watch gives a report of its reading, with no query in any address.
      const shared = (await worker.evaluate(
        (id) => (globalThis as unknown as { chrome: Chrome }).chrome.tabs.sendMessage(id, { type: 'segvue:pageReport' }, { frameId: 0 }),
        tabId,
      )) as { source: string; readings: Array<{ kind: string; findings: Array<{ id: string }> }> } | null;
      expect(shared?.source).toBe('page');
      expect(shared?.readings.map((r) => r.kind)).toEqual(['playback']);
      expect(shared?.readings[0]?.findings.map((f) => f.id)).toContain('rebuffering');

      // The page session view: the same reading, drawn from the views the page's watch sends over its port.
      const view = await openPage(`page-session.html?tab=${tabId}`);
      await expect(view.locator('.verdict .verdict-headline')).toBeVisible({ timeout: 10_000 });
      await expect(view.locator('.session-address')).toHaveText(`${fixtureOrigin}/page/watch.html`);
      await view.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await view.getByRole('button', { name: 'Copy report' }).click();
      const copied = await view.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain("Observed in: the site's own player");
    });

    test("reads a site's stream requests once its sites may be seen, and stops on request", async ({ context, fixtureOrigin, openPage }) => {
      const site = await context.newPage();
      await site.goto(`${fixtureOrigin}/page/net.html?session=DEMO`);
      await expect(site).toHaveTitle('ready');
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      type Chrome = {
        tabs: { query(q: object): Promise<Array<{ id?: number; url?: string }>>; sendMessage(id: number, m: object, o: object): Promise<unknown> };
        scripting: { executeScript(o: { target: { tabId: number }; files: string[] }): Promise<unknown> };
        action: { getBadgeText(o: { tabId: number }): Promise<string> };
        storage: { session: { get(keys: null): Promise<Record<string, unknown>> } };
      };
      type Status = { stopped: boolean; phase: string; net: { id: string; patterns: string[] } | null; endedAt: number | null; report: { page: string; video: boolean; network?: { watch?: string; findings: Array<{ id: string }>; figures: { requests: number; failed: number; received: { height: number | null; switches: number } | null } } | null } | null };
      const tabId = await worker.evaluate(async (url) => {
        const { chrome } = globalThis as unknown as { chrome: Chrome };
        return (await chrome.tabs.query({})).find((t) => t.url === url)!.id!;
      }, site.url());
      // The popup talks to the page's watch directly; a test does the same from an extension page.
      const popup = await openPage('popup.html');
      const tellPage = (m: object) =>
        popup.evaluate(
          ([id, msg]) => (globalThis as unknown as { chrome: Chrome }).chrome.tabs.sendMessage(id as number, msg as object, { frameId: 0 }).catch(() => null),
          [tabId, m] as const,
        );
      const inject = () =>
        popup.evaluate(async (id) => {
          await (globalThis as unknown as { chrome: Chrome }).chrome.scripting.executeScript({ target: { tabId: id }, files: ['page-watch.js'] });
        }, tabId);
      const read = async () => {
        const status = (await tellPage({ type: 'segvue:watchStatus' })) as Status | null;
        const badge = await popup.evaluate((id) => (globalThis as unknown as { chrome: Chrome }).chrome.action.getBadgeText({ tabId: id }), tabId);
        return { status, report: status?.report ?? null, network: status?.report?.network ?? null, badge };
      };
      // What the popup does on opening: start the watch.
      await inject();
      await expect.poll(async () => (await read()).status?.phase).toBe('none');
      // "Watch the network too": the page is told, then Chrome's answer (the test site is granted already, so no prompt).
      const startNetwork = async () => {
        await tellPage({ type: 'segvue:netAsk', patterns: ['http://127.0.0.1/*'] });
        await tellPage({ type: 'segvue:netAnswer', granted: true });
        await expect.poll(async () => (await read()).status?.phase).toBe('on');
        return (await read()).status!.net!.id;
      };
      const watchId = await startNetwork();
      expect((await read()).status?.net).toMatchObject({ patterns: ['http://127.0.0.1/*'] });
      await site.evaluate(() => (window as unknown as { go(): Promise<void> }).go());
      await expect(site).toHaveTitle('loaded');
      await expect.poll(async () => (await read()).network?.figures.failed, { timeout: 10_000 }).toBe(4);
      const { network } = await read();
      expect(network?.figures.requests).toBe(10);
      expect(network?.findings.map((f) => f.id)).toContain('failedRequests');
      // The playlists' copies, fetched again by the extension, name the rendition the segments came from.
      expect(network?.figures.received).toMatchObject({ height: 180, switches: 0 });
      await expect.poll(async () => (await read()).badge).toBe('!');
      // The reading has no query and no request address, and names the network watch it belongs to.
      const kept = (await read()).report!;
      expect(kept.page).toBe(`${fixtureOrigin}/page/net.html`);
      expect(JSON.stringify(kept)).not.toContain('session=DEMO');
      expect(JSON.stringify(kept)).not.toContain('seg_');
      expect(kept.network?.watch).toBe(watchId);
      // Nothing of the watch is kept in storage.
      expect(await popup.evaluate(() => (globalThis as unknown as { chrome: Chrome }).chrome.storage.session.get(null))).toEqual({});

      // The service worker stops (Chrome does so when it is idle): the port drops, so the network watch ends,
      // the video watch goes on, and nothing starts again by itself. Chrome reports the stop through DevTools.
      const cdp = await context.newCDPSession(popup);
      let stopped = false;
      cdp.on('ServiceWorker.workerVersionUpdated', (e: { versions: Array<{ scriptURL: string; runningStatus: string }> }) => {
        if (e.versions.some((v) => v.scriptURL.startsWith('chrome-extension://') && v.runningStatus === 'stopped')) stopped = true;
      });
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await expect.poll(() => stopped, { timeout: 15_000 }).toBe(true);
      await expect.poll(async () => (await read()).status?.phase).toBe('ended');
      expect((await read()).status).toMatchObject({ stopped: false, net: null, report: { video: true } });
      // Requests made now reach no network watch.
      await site.evaluate(() => (window as unknown as { go(): Promise<void> }).go());
      await site.waitForTimeout(1500);
      expect((await read()).network).toBeNull();
      // Started again by the person (the page's new port wakes a new worker): a new network watch.
      const second = await startNetwork();
      expect(second).not.toBe(watchId);
      await site.evaluate(() => (window as unknown as { go(): Promise<void> }).go());
      await expect.poll(async () => (await read()).network?.figures.failed, { timeout: 10_000 }).toBe(4);
      expect((await read()).network?.watch).toBe(second);
      await expect.poll(async () => (await read()).badge).toBe('!');

      // "Stop watching this page": the page's watch stops itself and drops its port; its badge goes.
      expect(await tellPage({ type: 'segvue:stopWatch' })).toBe(true);
      expect((await read()).status).toMatchObject({ stopped: true, net: null, report: null });
      await expect.poll(async () => (await read()).badge).toBe('');
      // Nothing comes back from the stopped page, and the popup opened again leaves it stopped.
      await site.evaluate(() => (window as unknown as { go(): Promise<void> }).go());
      await site.waitForTimeout(2000);
      await inject();
      expect((await read()).status).toMatchObject({ stopped: true, net: null, report: null });
      expect((await read()).badge).toBe('');
    });
  });
});
