import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageWatcher } from '../src/lib/page-watch';
import { badgeFor, isPageReport, type PageReport } from '../src/lib/page-report';
import { FakeVideo, fakeDocument } from './fake-video';
import type { SessionToViewer } from '../src/lib/net-watch';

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

function setup(videos: FakeVideo[], url = 'https://site.example/watch#t=1', doc: Document = fakeDocument(videos)) {
  const reports: PageReport[] = [];
  let href = url;
  const w = new PageWatcher({ doc, location: () => href, now: () => t, wallClock: () => 1_000_000 + t, send: (r) => reports.push(r) });
  w.start();
  // The background handed this page network watch w1.
  w.startNetwork('w1');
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

  it('sends a page session view everything once, then changes, every second; a newer view takes its place; stop ends it', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const { w } = setup([v], 'https://site.example/watch?session=SECRET');
    w.addRequest(seg(0), 'w1');
    const first: SessionToViewer[] = [];
    const detach = w.attachViewer((m) => first.push(m));
    expect(first.map((m) => m.type)).toEqual(['page', 'view', 'net']);
    expect(first[0]).toMatchObject({ page: 'https://site.example/watch', video: true, network: true });
    // The window the reading covers comes with the view, as the page's session measured it.
    expect((first[1] as { view: { observed: unknown } }).view.observed).toEqual({ startedAt: 1_000_000, spanMs: expect.any(Number) });
    expect((first[2] as { view: { replace: boolean; added: unknown[] } }).view).toMatchObject({ replace: true, added: [{}] });
    w.addRequest(seg(1), 'w1');
    pass(1000, () => (v.currentTime += 0.5));
    const net = first.filter((m) => m.type === 'net').at(-1) as { view: { replace: boolean; added: Array<{ url: string }> } };
    expect(net.view.replace).toBe(false);
    expect(net.view.added.map((r) => r.url)).toEqual(['https://cdn.example/live/seg_1.ts']);
    // A second view: the first is told the watch ended for it, and the second gets everything.
    const second: SessionToViewer[] = [];
    w.attachViewer((m) => second.push(m));
    expect(first.at(-1)).toEqual({ type: 'ended' });
    expect((second[2] as { view: { replace: boolean; added: unknown[] } }).view).toMatchObject({ replace: true, added: [{}, {}] });
    const before = first.length;
    pass(2000, () => (v.currentTime += 0.5));
    expect(first.length).toBe(before);
    detach(); // The older view's own detach no longer touches the newer one.
    pass(1000, () => (v.currentTime += 0.5));
    expect(second.filter((m) => m.type === 'view').length).toBeGreaterThan(2);
    w.stop();
    expect(second.at(-1)).toEqual({ type: 'ended' });
    const late: SessionToViewer[] = [];
    w.attachViewer((m) => late.push(m));
    expect(late).toEqual([{ type: 'ended' }]);
  });

  it('gives a report to share of both readings, with no query in any address, and none once stopped', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const { w } = setup([v], 'https://site.example/watch?session=SECRET#t=1');
    for (let i = 0; i < 4; i += 1) w.addRequest({ ...seg(i, i === 3 ? 404 : 200), url: `https://cdn.example/l/${i}.ts?token=SECRET` }, 'w1');
    pass(2000, () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    });
    const r = w.shareReport()!;
    expect(r).toMatchObject({ source: 'page', address: 'https://site.example/watch', startedAt: 1_000_000 });
    expect(r.readings.map((x) => x.kind)).toEqual(['playback', 'network']);
    expect(r.readings[1]!.basis).toEqual({ segments: 3, requests: 4 });
    expect(JSON.stringify(r)).not.toContain('SECRET');
    // Without a network watch, only the video's reading.
    w.endNetwork('w1');
    expect(w.shareReport()!.readings.map((x) => x.kind)).toEqual(['playback']);
    w.stop();
    expect(w.shareReport()).toBeNull();
  });

  it('adds the panel reading of the requests, and the badge follows the worse of the two', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const { w, last } = setup([v]);
    expect(last().network).toBeNull();
    for (let i = 0; i < 6; i += 1) w.addRequest(seg(i), 'w1');
    for (let i = 6; i < 10; i += 1) w.addRequest(seg(i, 404), 'w1');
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
    w.addRequest({ ...seg(0), url: 'https://cdn.example/live/master.m3u8', mimeType: '', startedAt: at(0), content: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720p.m3u8\n' }, 'w1');
    w.addRequest({ ...seg(0), url: 'https://cdn.example/live/720p.m3u8', mimeType: '', startedAt: at(1), content: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg_5.ts\n#EXT-X-ENDLIST\n' }, 'w1');
    w.addRequest({ ...seg(5), startedAt: at(2) }, 'w1');
    pass(2000);
    expect(last().network?.figures.received).toEqual({ width: 1280, height: 720, bitrate: 2_000_000, switches: 0, downswitches: 0 });
  });

  it('forgets the requests on another page address', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    const { w, last, go } = setup([v]);
    w.addRequest(seg(0, 404), 'w1');
    pass(2000);
    expect(last().network?.figures.requests).toBe(1);
    go('https://site.example/other');
    pass(2000);
    expect(last().network).toBeNull();
  });
});

describe('the watch keeps pages apart', () => {
  it("puts the old page's last events into the old reading, not the new page's", () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const { last, go } = setup([v]);
    v.fire('waiting');
    pass(500);
    v.fire('playing');
    pass(500);
    go('https://site.example/next');
    pass(2500, () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    });
    expect(last().page).toBe('https://site.example/next');
    expect(last().figures?.stallCount).toBe(0);
  });

  it('leaves out requests that started before the page address changed, and keeps the new page\'s first ones', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    const { w, last, go } = setup([v]);
    pass(1000);
    const sawOld = 1_000_000 + t;
    const req = (url: string, startedAt: number) => ({ url, status: 200, mimeType: '', startedAt, time: 100, timings: {}, bytes: 0, content: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360\n360p.m3u8\n' });
    // Started on the old page.
    w.addRequest(req('https://cdn.example/a/master.m3u8', sawOld - 300), 'w1');
    pass(500);
    go('https://site.example/other');
    // The new page's playlist, started and finished before the watch's next check saw the change.
    w.addRequest(req('https://cdn.example/b/master.m3u8', 1_000_000 + t + 100), 'w1');
    pass(1500);
    expect(last().network?.figures.requests).toBe(1);
  });

  it('splits the pages at the moment the browser says the address changed', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    const reports: PageReport[] = [];
    let href = 'https://site.example/a';
    let navigate: () => void = () => undefined;
    const w = new PageWatcher({
      doc: fakeDocument([v]),
      location: () => href,
      now: () => t,
      wallClock: () => 1_000_000 + t,
      send: (r) => reports.push(r),
      onNavigate: (cb) => (navigate = cb),
    });
    w.start();
    w.startNetwork('w1');
    pass(800);
    const req = (startedAt: number) => ({ url: 'https://cdn.example/s/seg_1.ts', status: 404, mimeType: 'video/mp2t', startedAt, time: 100, timings: {}, bytes: 0 });
    w.addRequest(req(1_000_000 + t - 100), 'w1');
    href = 'https://site.example/b';
    navigate();
    w.addRequest(req(1_000_000 + t - 50), 'w1');
    w.addRequest(req(1_000_000 + t + 10), 'w1');
    pass(2000);
    expect(reports.at(-1)!.page).toBe('https://site.example/b');
    expect(reports.at(-1)!.network?.figures.requests).toBe(1);
    w.stop();
  });

  it('drops its network reading when the network watch ends, and goes on with the video', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const play = () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    };
    const { w, last } = setup([v]);
    for (let i = 0; i < 4; i += 1) w.addRequest({ url: `https://cdn.example/s/seg_${i}.ts`, status: 404, mimeType: 'video/mp2t', startedAt: 1_000_000 + t, time: 50, timings: {}, bytes: 0 }, 'w1');
    pass(2000, play);
    expect(badgeFor(last()).text).toBe('!');
    w.endNetwork('w1');
    expect(last().network).toBeNull();
    expect(last().video).toBe(true);
    expect(badgeFor(last()).text).toBe('');
    // A request that started before the end, passed on late, isn't read.
    w.addRequest({ url: 'https://cdn.example/s/seg_9.ts', status: 404, mimeType: 'video/mp2t', startedAt: 1_000_000 + t - 10, time: 50, timings: {}, bytes: 0 }, 'w1');
    pass(2000, play);
    expect(last().network).toBeNull();
  });

  it('reads requests only under the network watch it took, and starts over on a new one', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    const play = () => {
      v.currentTime += 0.5;
      v.bufferEnd += 0.5;
    };
    const { w, last } = setup([v]);
    const req = (i: number, status: number) => ({ url: `https://cdn.example/s/seg_${i}.ts`, status, mimeType: 'video/mp2t', startedAt: 1_000_000 + t + i, time: 50, timings: {}, bytes: 0 });
    for (let i = 0; i < 4; i += 1) w.addRequest(req(i, 404), 'w1');
    // A request under a watch this page never took is not read.
    w.addRequest(req(5, 404), 'w9');
    pass(2000, play);
    expect(last().network).toMatchObject({ watch: 'w1', figures: { failed: 4 } });
    expect(w.current()?.network?.watch).toBe('w1');
    // A new watch: what was read under w1 goes.
    w.startNetwork('w2');
    for (let i = 10; i < 12; i += 1) w.addRequest(req(i, 200), 'w2');
    w.addRequest(req(13, 404), 'w1');
    pass(2000, play);
    expect(last().network).toMatchObject({ watch: 'w2', figures: { requests: 2, failed: 0 } });
    // An end of an older watch, heard late, leaves the newer one.
    w.endNetwork('w1');
    expect(last().network).toMatchObject({ watch: 'w2' });
    w.endNetwork('w2');
    expect(last().network).toBeNull();
  });

  it('removes its address-change listeners when stopped', () => {
    let listeners = 0;
    const w = new PageWatcher({
      doc: fakeDocument([]),
      location: () => 'https://site.example/a',
      now: () => t,
      send: () => undefined,
      onNavigate: () => {
        listeners += 2;
        return () => (listeners -= 2);
      },
    });
    for (let i = 0; i < 3; i += 1) {
      w.start();
      w.stop();
    }
    expect(listeners).toBe(0);
  });

  it('looks in shadow roots too when none of the page\'s own videos plays', () => {
    const preview = new FakeVideo();
    const player = new FakeVideo();
    player.play();
    const shadow = { querySelectorAll: (sel: string) => (sel === 'video' ? [player] : []) };
    const doc = { querySelectorAll: (sel: string) => (sel === 'video' ? [preview] : [{ shadowRoot: shadow }]) } as unknown as Document;
    const { last } = setup([preview, player], 'https://site.example/watch', doc);
    pass(1000, () => (player.currentTime += 0.5));
    expect(last().video).toBe(true);
    player.fire('waiting');
    pass(2000);
    player.fire('playing');
    pass(2000, () => (player.currentTime += 0.5));
    expect(last().figures?.stallCount).toBe(1);
  });

  it('keeps no query and no request address in a report', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    const { w, last } = setup([v], 'https://site.example/watch?session=DEMO#t=1');
    for (let i = 0; i < 4; i += 1) w.addRequest({ url: `https://cdn.example/s/seg_${i}.ts?token=EXAMPLE`, status: 403, mimeType: 'video/mp2t', startedAt: 1_000_000 + i, time: 50, timings: {}, bytes: 0 }, 'w1');
    pass(2000);
    const text = JSON.stringify(last());
    expect(last().page).toBe('https://site.example/watch');
    expect(last().network?.findings.length).toBeGreaterThan(0);
    expect(text).not.toContain('DEMO');
    expect(text).not.toContain('EXAMPLE');
    expect(Object.keys(last().network!.findings[0]!).sort()).toEqual(['headline', 'id', 'level']);
  });

  it('sends nothing once stopped', () => {
    const v = new FakeVideo();
    v.play();
    const { w, reports } = setup([v]);
    w.stop();
    const n = reports.length;
    w.setGoal('live');
    w.addRequest({ url: 'https://cdn.example/s/seg_1.ts', status: 404, mimeType: 'video/mp2t', startedAt: 1_000_000, time: 50, timings: {}, bytes: 0 }, 'w1');
    pass(4000);
    expect(reports.length).toBe(n);
  });

  it('looks in open shadow roots only when the page has no video of its own, and not every second', () => {
    const v = new FakeVideo();
    v.play();
    let walks = 0;
    const shadow = { querySelectorAll: (sel: string) => (sel === 'video' ? [v] : []) };
    const doc = {
      querySelectorAll: (sel: string) => {
        if (sel === 'video') return [];
        walks += 1;
        return [{ shadowRoot: shadow }];
      },
    } as unknown as Document;
    const { last } = setup([v], 'https://site.example/watch', doc);
    pass(10_000, () => (v.currentTime += 0.5));
    expect(last().video).toBe(true);
    expect(walks).toBeLessThanOrEqual(3);
  });
});

describe('page reports', () => {
  const report: PageReport = { page: 'https://site.example/', video: true, state: 'warn', findings: [], figures: null };

  it('accepts only well-formed reports from a page', () => {
    expect(isPageReport(report)).toBe(true);
    expect(isPageReport({ page: 1 })).toBe(false);
    expect(isPageReport(null)).toBe(false);
  });

  it('marks only a warning or worse', () => {
    expect(badgeFor({ ...report, state: 'bad' })).toEqual({ text: '!', color: '#d93025' });
    expect(badgeFor({ ...report, state: 'failed' }).text).toBe('!');
    for (const state of ['ok', 'unknown', 'waiting'] as const) expect(badgeFor({ ...report, state }).text).toBe('');
    expect(badgeFor({ ...report, video: false }).text).toBe('');
    expect(badgeFor(null).text).toBe('');
  });
});
