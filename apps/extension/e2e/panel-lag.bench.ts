import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './extension';

/**
 * How late the segment chart redraws after the worker reports a new segment:
 * on the player page alone, then in SegVue's DevTools panel for the same tab.
 * The panel page runs as an ordinary extension page with the devtools API
 * stubbed, and gets the player's stream requests as finished-request events,
 * so it does the same work as when it inspects a real tab. Not part of e2e.
 */
const WINDOW_MS = Number(process.env.SEGVUE_LAG_WINDOW_MS ?? 40_000);

/** Logs, in wall-clock ms, worker views that carry segments, segment chart redraws, and the panel link's segment messages. */
const INSTRUMENT = () => {
  const now = () => performance.timeOrigin + performance.now();
  const log = { views: [] as number[], draws: [] as number[], sends: [] as Array<[number, number]>, recv: [] as Array<[number, number]> };
  (window as unknown as { __lag: typeof log }).__lag = log;
  const Base = window.Worker;
  window.Worker = class extends Base {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener('message', (e: MessageEvent) => {
        const d = e.data as { type?: string; view?: { segments?: unknown; segmentsDelta?: { add: { t: unknown[] } } } };
        if (d?.type !== 'view' || !d.view) return;
        if (d.view.segments || (d.view.segmentsDelta && d.view.segmentsDelta.add.t.length > 0)) log.views.push(now());
      });
    }
  } as typeof Worker;
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (this: CanvasRenderingContext2D, ...args: [number, number, number, number]) {
    const title = (this.canvas as HTMLCanvasElement).closest?.('section.chart')?.querySelector('h3')?.textContent ?? '';
    if (/segment|세그먼트|セグメント/i.test(title)) log.draws.push(now());
    return clear.apply(this, args);
  };
  const post = BroadcastChannel.prototype.postMessage;
  BroadcastChannel.prototype.postMessage = function (this: BroadcastChannel, m: unknown) {
    const msg = m as { type?: string; data?: Array<{ length: number }> };
    if (msg?.type === 'segments') log.sends.push([now(), msg.data?.[0]?.length ?? 0]);
    return post.call(this, m);
  };
  const listen = new BroadcastChannel('segvue-panel-link');
  listen.onmessage = (e) => {
    const msg = e.data as { type?: string; data?: Array<{ length: number }> };
    if (msg?.type === 'segments') log.recv.push([now(), msg.data?.[0]?.length ?? 0]);
  };
};

/** A devtools API for the panel page, inspecting `tabId`; `__feed` delivers a finished request. */
const STUB_DEVTOOLS = (tabId: number) => {
  const finished: Array<(e: unknown) => void> = [];
  const noop = { addListener() {}, removeListener() {} };
  const api = {
    inspectedWindow: { tabId, eval: (_code: string, cb?: (r: unknown, e: unknown) => void) => cb?.(undefined, { isException: true }) },
    network: {
      getHAR: (cb: (log: { entries: unknown[] }) => void) => cb({ entries: [] }),
      onRequestFinished: { addListener: (fn: (e: unknown) => void) => finished.push(fn), removeListener() {} },
      onNavigated: noop,
    },
    panels: { themeName: 'default' },
  };
  // The extension reads `browser` when Chrome has it, else `chrome`.
  for (const host of [(globalThis as { chrome?: object }).chrome, (globalThis as { browser?: object }).browser]) {
    if (host) Object.defineProperty(host, 'devtools', { value: api, configurable: true });
  }
  (window as unknown as { __feed: (r: { url: string; status: number; mime: string; size: number; time: number }) => void }).__feed = (r) => {
    const entry = {
      request: { url: r.url, method: 'GET', headers: [] },
      response: { status: r.status, headers: [], httpVersion: 'http/1.1', bodySize: r.size, content: { mimeType: r.mime, size: r.size } },
      startedDateTime: new Date(Date.now() - r.time).toISOString(),
      time: r.time,
      timings: { blocked: 0, dns: -1, connect: -1, ssl: -1, send: 0, wait: r.time / 2, receive: r.time / 2 },
      getContent: (cb: (c: string, enc: string) => void) => cb('', ''),
    };
    for (const fn of finished) fn(entry);
  };
};

type Lag = { views: number[]; draws: number[]; sends: Array<[number, number]>; recv: Array<[number, number]> };

const readLog = (page: Page) => page.evaluate(() => (window as unknown as { __lag: Lag }).__lag);
const resetLog = (page: Page) =>
  page.evaluate(() => {
    const l = (window as unknown as { __lag: Lag }).__lag;
    l.views.length = 0;
    l.draws.length = 0;
    l.sends.length = 0;
    l.recv.length = 0;
  });

function stats(values: number[]) {
  const v = [...values].sort((a, b) => a - b);
  const at = (p: number) => Math.round((v[Math.min(v.length - 1, Math.floor(v.length * p))] ?? NaN) * 10) / 10;
  return { n: v.length, median: at(0.5), p95: at(0.95), max: Math.round((v[v.length - 1] ?? NaN) * 10) / 10 };
}

/** For each view, the time until the first redraw after it. */
function lags(views: number[], draws: number[]): number[] {
  return views.map((t) => draws.find((d) => d >= t)).map((d, i) => (d === undefined ? NaN : d - (views[i] as number))).filter((x) => Number.isFinite(x));
}

test.setTimeout(10 * 60_000);

test('segment chart redraw lag: player page vs DevTools panel', async ({ context, extensionId, fixtureOrigin }) => {
  await context.addInitScript(INSTRUMENT);
  const player = await context.newPage();
  await player.setViewportSize({ width: 1280, height: 900 });
  await player.goto(`chrome-extension://${extensionId}/player.html?url=${encodeURIComponent(`${fixtureOrigin}/endless.m3u8`)}`);
  await expect(player.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
  await player.locator('video').evaluate((v: HTMLVideoElement) => v.play());
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(2);
  await player.waitForTimeout(10_000);

  // A: the player page draws the chart itself.
  await resetLog(player);
  await player.waitForTimeout(WINDOW_MS);
  const a = await readLog(player);

  // B: the panel for this tab opens and draws it instead.
  const tabId = await player.evaluate(async () => (await chrome.tabs.getCurrent())?.id ?? -1);
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 900 });
  await panel.addInitScript(STUB_DEVTOOLS, tabId);
  panel.on('pageerror', (e) => console.log(`PANEL ERROR ${e.message}`));
  panel.on('console', (m) => m.type() === 'error' && console.log(`PANEL CONSOLE ${m.text()}`));
  await panel.goto(`chrome-extension://${extensionId}/devtools-panel.html`);
  context.on('requestfinished', async (req) => {
    if (!/\.(m3u8|ts)(\?|$)/.test(req.url()) || panel.isClosed()) return;
    const res = await req.response();
    const timing = req.timing();
    const size = (await res?.body().catch(() => null))?.length ?? 0;
    const mime = res?.headers()['content-type'] ?? '';
    await panel
      .evaluate((r) => (window as unknown as { __feed: (x: typeof r) => void }).__feed(r), { url: req.url(), status: res?.status() ?? 0, mime, size, time: Math.max(1, timing.responseEnd) })
      .catch(() => undefined);
  });
  await expect(panel.locator('section.chart h3').first())
    .toBeVisible({ timeout: 30_000 })
    .catch(async (e) => {
      console.log(`PANEL TEXT ${(await panel.locator('body').innerText()).slice(0, 600)}`);
      throw e;
    });
  await player.waitForTimeout(5_000);
  await resetLog(player);
  await resetLog(panel);
  await player.waitForTimeout(WINDOW_MS);
  const bPlayer = await readLog(player);
  const bPanel = await readLog(panel);
  const playerDrawsWhilePanel = bPlayer.draws.length;

  const sendToRecv = bPlayer.sends.map(([t, n]) => bPanel.recv.find(([r, m]) => r >= t && m === n)).map((r, i) => (r ? r[0] - (bPlayer.sends[i] as [number, number])[0] : NaN));
  const result = {
    windowMs: WINDOW_MS,
    playerOnly: { segmentViews: a.views.length, redraws: a.draws.length, viewToRedrawMs: stats(lags(a.views, a.draws)) },
    withPanel: {
      segmentViews: bPlayer.views.length,
      playerRedraws: playerDrawsWhilePanel,
      sends: bPlayer.sends.length,
      received: bPanel.recv.length,
      panelRedraws: bPanel.draws.length,
      viewToSendMs: stats(lags(bPlayer.views, bPlayer.sends.map(([t]) => t))),
      sendToReceiveMs: stats(sendToRecv.filter((x) => Number.isFinite(x))),
      viewToPanelRedrawMs: stats(lags(bPlayer.views, bPanel.draws)),
      receiveToPanelRedrawMs: stats(lags(bPanel.recv.map(([t]) => t), bPanel.draws)),
    },
  };
  console.log(`LAG ${JSON.stringify(result)}`);
  writeFileSync('perf-results.json', JSON.stringify(result, null, 2));
});
