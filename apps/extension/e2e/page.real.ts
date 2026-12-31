import { createServer, type Server } from 'node:http';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { pageStreams } from '@segvue/core';
import { scanPage } from '../src/lib/page-scan';

/**
 * Probe, not merged (field-131, 1.3.0 as released): the popup's page watch on public streams played by a page's own player
 * (hls.js or dash.js on a local page, the stream from the real CDN). Reports what the popup would
 * show: the streams it lists, the playback reading, the network reading and the toolbar mark.
 */

const here = fileURLToPath(new URL('.', import.meta.url));
const EXTENSION = join(here, '..', '.output', 'chrome-mv3');
const OUT = join(here, '..', 'field-report');
const HLS = join(here, '..', 'node_modules', 'hls.js', 'dist', 'hls.min.js');
// dashjs exports no package.json: its folder is found from here, as pnpm links it.
const DASH = join(here, '..', 'node_modules', 'dashjs', 'dist', 'modern', 'umd', 'dash.all.min.js');
const PLAY_MS = 30_000;

const CASES = [
  { id: 'mux-bbb', kind: 'hls', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
  { id: 'apple-advanced-fmp4', kind: 'hls', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8' },
  { id: 'akamai-live-hls', kind: 'hls', url: 'https://cph-p2p-msl.akamaized.net/hls/live/2000341/test/master.m3u8' },
  { id: 'akamai-bbb-dash', kind: 'dash', url: 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd' },
  { id: 'dashif-livesim', kind: 'dash', url: 'https://livesim2.dashif.org/livesim2/testpic_2s/Manifest.mpd' },
] as const;

interface PageResult {
  id: string;
  played: boolean;
  listed: string[];
  mse: number;
  phase: string | null;
  video: { state: string; findings: string[]; figures: unknown } | null;
  network: { state: string; findings: string[]; figures: unknown } | null;
  badge: string;
  pageErrors: string[];
  /** What the page itself received after the watch started: playlists, segments and the cache marks in their headers. */
  seen?: { playlists: number; segments: number; marks: Record<string, number> };
  /** Copy report as the popup gets it: each reading's window, the elapsed time, and whether any address kept a query. */
  report?: { startedAt: number | null; elapsedMs: number | null; windows: Array<{ kind: string; startedAt: number | null; spanMs: number } | null>; query: boolean } | null;
  note?: string;
}

const results: PageResult[] = [];

function playerPage(kind: 'hls' | 'dash', url: string): string {
  const start =
    kind === 'hls'
      ? `const h = new Hls(); h.loadSource(${JSON.stringify(url)}); h.attachMedia(v);`
      : `const p = dashjs.MediaPlayer().create(); p.initialize(v, ${JSON.stringify(url)}, true);`;
  return `<!doctype html><meta charset="utf-8"><title>site</title><video id="v" muted autoplay playsinline width="640"></video>
<script src="/${kind}.js"></script><script>const v = document.getElementById('v'); ${start} v.play().catch(() => {});</script>`;
}

async function serve(): Promise<{ server: Server; origin: string }> {
  const libs: Record<string, string> = { '/hls.js': await readFile(HLS, 'utf8'), '/dash.js': await readFile(DASH, 'utf8') };
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (libs[u.pathname]) return void res.writeHead(200, { 'content-type': 'text/javascript' }).end(libs[u.pathname]);
    const kind = u.searchParams.get('kind') === 'dash' ? 'dash' : 'hls';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(playerPage(kind, u.searchParams.get('src') ?? ''));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  return { server, origin: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}` };
}

/** The built extension, as after a person granted the local page and the stream's site. */
async function extensionFor(host: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'segvue-page-'));
  await cp(EXTENSION, dir, { recursive: true });
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as { host_permissions?: string[] };
  manifest.host_permissions = [...(manifest.host_permissions ?? []), 'http://127.0.0.1/*', `https://${host}/*`];
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  return dir;
}

type Chrome = {
  tabs: { query(q: object): Promise<Array<{ id?: number; url?: string }>>; sendMessage(id: number, m: object, o: object): Promise<unknown> };
  scripting: { executeScript(o: { target: { tabId: number }; files: string[] }): Promise<unknown> };
  action: { getBadgeText(o: { tabId: number }): Promise<string> };
};

test.describe.configure({ mode: 'serial' });

for (const c of CASES) {
  test(`page watch: ${c.id}`, async () => {
    test.setTimeout(150_000);
    const { server, origin } = await serve();
    const host = new URL(c.url).host;
    const ext = await extensionFor(host);
    const context: BrowserContext = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required'],
    });
    const result: PageResult = { id: c.id, played: false, listed: [], mse: 0, phase: null, video: null, network: null, badge: '', pageErrors: [] };
    try {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      const extensionId = new URL(worker.url()).host;
      // What Chrome hands webRequest for the stream's site: the x-cache values, in the order given.
      await worker.evaluate((h) => {
        const g = globalThis as unknown as { __xc: Record<string, number>; __since: number; __done: Record<string, number>; __hx: Record<string, string>; chrome: { webRequest: { onHeadersReceived: { addListener(f: (d: { requestId: string; timeStamp: number; responseHeaders?: Array<{ name: string; value?: string }> }) => void, filter: object, extra: string[]): void }; onCompleted: { addListener(f: (d: { requestId: string; timeStamp: number; fromCache: boolean; statusCode: number }) => void, filter: object): void } } } };
        g.__xc = {};
        g.__done = {};
        g.__hx = {};
        g.__since = Infinity;
        g.chrome.webRequest.onCompleted.addListener(
          (d) => {
            if (d.timeStamp < g.__since) return;
            const key = `fromCache=${d.fromCache} status=${d.statusCode} x-cache=${g.__hx[d.requestId] ?? '(none)'}`;
            g.__done[key] = (g.__done[key] ?? 0) + 1;
          },
          { urls: [`https://${h}/*`] },
        );
        g.chrome.webRequest.onHeadersReceived.addListener(
          (d) => {
            const v = (d.responseHeaders ?? []).filter((x) => x.name.toLowerCase() === 'x-cache').map((x) => x.value).join(' | ');
            g.__hx[d.requestId] = v || '(none)';
            g.__xc[v || '(none)'] = (g.__xc[v || '(none)'] ?? 0) + 1;
          },
          { urls: [`https://${h}/*`] },
          ['responseHeaders'],
        );
      }, host);
      const site: Page = await context.newPage();
      site.on('pageerror', (e) => result.pageErrors.push(e.message));
      const siteUrl = `${origin}/?kind=${c.kind}&src=${encodeURIComponent(c.url)}`;
      await site.goto(siteUrl);
      result.played = await site
        .waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 1, null, { timeout: 30_000 })
        .then(() => true, () => false);
      // What the popup lists: the same scan, in the page.
      const found = pageStreams([await site.evaluate(scanPage)]);
      result.listed = found.streams.filter((s) => !s.under).map((s) => s.url);
      result.mse = found.mseVideos;

      const tool = await context.newPage();
      await tool.goto(`chrome-extension://${extensionId}/options.html`);
      const tabId = await tool.evaluate(async (url) => {
        const { chrome } = globalThis as unknown as { chrome: Chrome };
        return (await chrome.tabs.query({})).find((t) => t.url === url)!.id!;
      }, site.url());
      const tell = (m: object) =>
        tool.evaluate(([id, msg]) => (globalThis as unknown as { chrome: Chrome }).chrome.tabs.sendMessage(id as number, msg as object, { frameId: 0 }).catch(() => null), [tabId, m] as const);
      await tool.evaluate(async (id) => {
        await (globalThis as unknown as { chrome: Chrome }).chrome.scripting.executeScript({ target: { tabId: id }, files: ['page-watch.js'] });
      }, tabId);
      await expect.poll(async () => ((await tell({ type: 'segvue:watchStatus' })) as { phase?: string } | null)?.phase ?? null, { timeout: 10_000 }).toBe('none');
      await tell({ type: 'segvue:netAsk', patterns: ['http://127.0.0.1/*', `https://${host}/*`] });
      await tell({ type: 'segvue:netAnswer', granted: true });
      await expect.poll(async () => ((await tell({ type: 'segvue:watchStatus' })) as { phase?: string } | null)?.phase ?? null, { timeout: 10_000 }).toBe('on');
      const seen = { playlists: 0, segments: 0, marks: {} as Record<string, number> };
      // Which responses came from the browser's own cache, as DevTools sees it.
      const cdp = await context.newCDPSession(site);
      await cdp.send('Network.enable');
      const cached = new Set<string>();
      cdp.on('Network.responseReceived', (e: { response: { url: string; fromDiskCache?: boolean; fromPrefetchCache?: boolean; fromServiceWorker?: boolean } }) => {
        if (e.response.fromDiskCache || e.response.fromPrefetchCache) cached.add(e.response.url);
      });
      cdp.on('Network.requestServedFromCache', () => (seen.marks['(served from memory cache)'] = (seen.marks['(served from memory cache)'] ?? 0) + 1));
      site.on('response', async (resp) => {
        const u = resp.url();
        if (!u.startsWith('https://')) return;
        if (/\.(m3u8|mpd)(\?|$)/i.test(u)) seen.playlists += 1;
        else seen.segments += 1;
        await new Promise((r) => setTimeout(r, 50));
        const from = cached.has(u) ? 'browser cache' : 'network';
        const h = await resp.allHeaders().catch(() => ({}) as Record<string, string>);
        for (const name of ['x-cache', 'cf-cache-status', 'x-cache-status', 'age', 'cache-status', 'x-served-by']) {
          const v = h[name];
          if (v !== undefined) {
            const key = `${from} ${name}: ${name === 'age' ? (Number(v) > 0 ? '>0' : v) : v.slice(0, 40)}`;
            seen.marks[key] = (seen.marks[key] ?? 0) + 1;
          }
        }
      });
      result.seen = seen;
      await worker.evaluate(() => void ((globalThis as unknown as { __since: number }).__since = Date.now()));
      // Requests from now on: seek back so the player loads segments again even when the buffer was full.
      await site.evaluate(() => {
        const v = document.querySelector('video');
        if (v && Number.isFinite(v.duration)) v.currentTime = 0;
      });
      await site.bringToFront();
      await site.waitForTimeout(PLAY_MS);
      const status = (await tell({ type: 'segvue:watchStatus' })) as {
        phase: string;
        report: { state: string; findings: Array<{ id: string }>; figures: unknown; network?: { state: string; findings: Array<{ id: string }>; figures: unknown } | null } | null;
      } | null;
      result.phase = status?.phase ?? null;
      const r = status?.report ?? null;
      result.video = r && { state: r.state, findings: r.findings.map((f) => f.id), figures: r.figures };
      result.network = r?.network ? { state: r.network.state, findings: r.network.findings.map((f) => f.id), figures: r.network.figures } : null;
      seen.marks['webRequest x-cache'] = (await worker.evaluate(() => (globalThis as unknown as { __xc: Record<string, number> }).__xc).catch(() => null)) as never;
      seen.marks['webRequest completed since start'] = (await worker.evaluate(() => (globalThis as unknown as { __done: Record<string, number> }).__done).catch(() => null)) as never;
      const shared = (await tell({ type: 'segvue:pageReport' })) as { startedAt: number | null; elapsedMs: number | null; readings: Array<{ kind: string; observed: { startedAt: number | null; spanMs: number } | null }> } | null;
      result.report = shared && {
        startedAt: shared.startedAt,
        elapsedMs: shared.elapsedMs,
        windows: shared.readings.map((x) => (x.observed ? { kind: x.kind, ...x.observed } : null)),
        query: /https?:[^"\s]*[?#]/.test(JSON.stringify(shared)),
      };
      result.badge = await tool.evaluate((id) => (globalThis as unknown as { chrome: Chrome }).chrome.action.getBadgeText({ tabId: id }), tabId);
    } catch (e) {
      result.note = e instanceof Error ? e.message.split('\n')[0] : String(e);
    } finally {
      results.push(result);
      await context.close();
      server.close();
      await rm(ext, { recursive: true, force: true });
    }
    expect(result.pageErrors).toEqual([]);
  });
}

test.afterAll(() => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'page-report.json'), JSON.stringify(results, null, 2));
  const lines = ['## Page watch (popup) on public streams', '', '| Stream | Played | Listed | Phase | Video | Network | Mark | Report | Note |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const r of results) {
    const n = r.network?.figures as { requests?: number; failed?: number; medianTtfbMs?: number | null; hitRatio?: number | null; received?: { height: number | null; switches: number } | null } | undefined;
    const net = r.network ? `${r.network.state}: ${n?.requests ?? '?'} req, ${n?.failed ?? '?'} failed, ttfb ${n?.medianTtfbMs ?? '-'} ms, hit ${n?.hitRatio ?? '-'}, rx ${n?.received ? `${n.received.height ?? '?'}p/${n.received.switches} sw` : '-'}; ${r.network.findings.join(', ') || '-'}` : 'none';
    const vid = r.video ? `${r.video.state}; ${r.video.findings.join(', ') || '-'}` : 'none';
    lines.push(`<!-- ${r.id} seen: ${JSON.stringify(r.seen ?? null)} -->`);
    const rp = r.report ? `${r.report.windows.map((w) => (w ? `${w.kind} ${w.startedAt === null ? '?' : 'at'} ${Math.round(w.spanMs / 100) / 10}s` : 'none')).join(', ')}; elapsed ${r.report.elapsedMs === null ? '-' : `${Math.round(r.report.elapsedMs / 100) / 10}s`}; query ${r.report.query}` : 'none';
    lines.push(`| ${r.id} | ${r.played} | ${r.listed.length} (mse ${r.mse}) | ${r.phase ?? '-'} | ${vid} | ${net} | ${r.badge || '-'} | ${rp} | ${r.note ?? (r.pageErrors.join('; ') || '')} |`);
  }
  writeFileSync(join(OUT, 'page-report.md'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
});
