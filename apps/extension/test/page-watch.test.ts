import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageWatcher } from '../src/lib/page-watch';
import { badgeFor, isPageReportMessage, PAGE_REPORT, pageReportKey, type PageReport } from '../src/lib/page-report';
import { PageReports } from '../src/lib/page-reports';
import { FakeVideo, fakeDocument } from './fake-video';

let t = 0;
beforeEach(() => {
  vi.useFakeTimers();
  t = 0;
});
afterEach(() => vi.useRealTimers());

/** Moves the clock and the timers together, a half second at a time. */
function pass(ms: number, each?: () => void) {
  for (let left = ms; left > 0; left -= 500) {
    t += 500;
    each?.();
    vi.advanceTimersByTime(500);
  }
}

function setup(videos: FakeVideo[], url = 'https://site.example/watch#t=1') {
  const reports: PageReport[] = [];
  let href = url;
  const w = new PageWatcher({ doc: fakeDocument(videos), location: () => href, now: () => t, send: (r) => reports.push(r) });
  w.start();
  return { w, reports, last: () => reports.at(-1)!, go: (u: string) => (href = u) };
}

describe('the watch on a site page', () => {
  it('says so when the page has no video', () => {
    const { last } = setup([]);
    expect(last()).toMatchObject({ page: 'https://site.example/watch', video: false, state: 'waiting' });
    expect(badgeFor(last()).text).toBe('');
  });

  it('joins a playing video and reads a stall the way the player does', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 30;
    v.videoWidth = 1920;
    v.videoHeight = 1080;
    v.bufferEnd = 40;
    const { last } = setup([v]);
    const play = () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    };
    pass(3000, play);
    expect(last().video).toBe(true);
    expect(last().findings).toEqual([]);
    // Without the network there is nothing to call it healthy by.
    expect(last().state).toBe('unknown');
    expect(badgeFor(last()).text).toBe('');
    v.fire('waiting');
    pass(3000);
    v.fire('playing');
    pass(2000, play);
    expect(last().findings[0]?.id).toBe('rebuffering');
    expect(last().figures).toMatchObject({ stallCount: 1, width: 1920, height: 1080 });
    expect(['warn', 'bad']).toContain(last().state);
    expect(badgeFor(last()).text).toBe('!');
  });

  it('sends only when something a reader sees changed', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 5;
    v.bufferEnd = 20;
    const { reports } = setup([v]);
    // The playhead moves while the buffer stays ahead by the same whole seconds.
    const play = () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    };
    pass(1000, play);
    const n = reports.length;
    pass(4000, play);
    expect(reports.slice(n).map((r) => JSON.stringify(r))).toEqual([]);
  });

  it('starts over on another page address or another video, and stays with a playing one', () => {
    const a = new FakeVideo();
    a.play();
    a.currentTime = 10;
    const b = new FakeVideo();
    b.clientWidth = 1920;
    b.clientHeight = 1080;
    const { last, go } = setup([a, b]);
    a.fire('waiting');
    pass(2000);
    a.fire('playing');
    pass(1000, () => (a.currentTime += 0.5));
    expect(last().figures?.stallCount).toBe(1);
    // A larger video that doesn't play doesn't take over.
    pass(2000, () => (a.currentTime += 0.5));
    expect(last().figures?.stallCount).toBe(1);
    go('https://site.example/next');
    pass(2000, () => (a.currentTime += 0.5));
    expect(last()).toMatchObject({ page: 'https://site.example/next' });
    expect(last().figures?.stallCount).toBe(0);
  });
});

describe('the page watch with stream requests', () => {
  const seg = (i: number, status = 200) => ({
    url: `https://cdn.example/live/seg_${i}.ts`,
    status,
    mimeType: 'video/mp2t',
    startedAt: 1_000_000 + i * 2000,
    time: 300,
    timings: { blocked: 0, send: 0, wait: 80, receive: 220 },
    bytes: 0,
    bytesUnknown: true,
  });

  it('adds the panel reading of the requests, and the badge follows the worse of the two', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const { w, last } = setup([v]);
    expect(last().network).toBeNull();
    for (let i = 0; i < 6; i += 1) w.addRequest(seg(i));
    for (let i = 6; i < 10; i += 1) w.addRequest(seg(i, 404));
    pass(2000, () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    });
    const net = last().network!;
    expect(net.figures).toMatchObject({ requests: 10, failed: 4, medianTtfbMs: 80 });
    expect(net.findings.map((f) => f.id)).toContain('failedRequests');
    expect(['warn', 'bad']).toContain(net.state);
    // The playback itself has nothing to say; the network makes the mark.
    expect(last().findings).toEqual([]);
    expect(badgeFor(last()).text).toBe('!');
  });

  it("names the quality received once a manifest's copy came with its playlist", () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    const { w, last } = setup([v]);
    const at = (i: number) => 1_000_000 + i * 1000;
    w.addRequest({ ...seg(0), url: 'https://cdn.example/live/master.m3u8', mimeType: '', startedAt: at(0), content: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720p.m3u8\n' });
    w.addRequest({ ...seg(0), url: 'https://cdn.example/live/720p.m3u8', mimeType: '', startedAt: at(1), content: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg_5.ts\n#EXT-X-ENDLIST\n' });
    w.addRequest({ ...seg(5), startedAt: at(2) });
    pass(2000);
    expect(last().network?.figures.received).toEqual({ width: 1280, height: 720, bitrate: 2_000_000, switches: 0, downswitches: 0 });
  });

  it('forgets the requests on another page address', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    const { w, last, go } = setup([v]);
    w.addRequest(seg(0, 404));
    pass(2000);
    expect(last().network?.figures.requests).toBe(1);
    go('https://site.example/other');
    pass(2000);
    expect(last().network).toBeNull();
  });
});

describe('page reports in the background', () => {
  const report: PageReport = { page: 'https://site.example/', video: true, state: 'warn', findings: [], figures: null };

  it('accepts only well-formed reports from a tab', () => {
    expect(isPageReportMessage({ type: PAGE_REPORT, report })).toBe(true);
    expect(isPageReportMessage({ type: PAGE_REPORT, report: { page: 1 } })).toBe(false);
    expect(isPageReportMessage({ type: 'other', report })).toBe(false);
  });

  it('keeps the newest report per tab, sets its badge and drops both', async () => {
    const store = new Map<string, unknown>();
    const badges = new Map<number, { text: string; color: string }>();
    const r = new PageReports({
      store: {
        set: async (items) => void Object.entries(items).forEach(([k, v]) => store.set(k, v)),
        remove: async (k) => void store.delete(k),
      },
      badge: async (tabId, text, color) => void badges.set(tabId, { text, color }),
    });
    expect(r.receive({ type: PAGE_REPORT, report }, undefined)).toBe(false);
    expect(r.receive({ type: PAGE_REPORT, report }, 7)).toBe(true);
    await vi.runAllTimersAsync();
    expect(store.get(pageReportKey(7))).toEqual(report);
    expect(badges.get(7)?.text).toBe('!');
    await r.save(7, { ...report, state: 'ok' });
    expect(badges.get(7)?.text).toBe('');
    await r.drop(7);
    expect(store.has(pageReportKey(7))).toBe(false);
  });

  it('marks only a warning or worse', () => {
    expect(badgeFor({ ...report, state: 'bad' })).toEqual({ text: '!', color: '#d93025' });
    expect(badgeFor({ ...report, state: 'failed' }).text).toBe('!');
    for (const state of ['ok', 'unknown', 'waiting'] as const) expect(badgeFor({ ...report, state }).text).toBe('');
    expect(badgeFor({ ...report, video: false }).text).toBe('');
    expect(badgeFor(null).text).toBe('');
  });
});
