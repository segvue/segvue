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
