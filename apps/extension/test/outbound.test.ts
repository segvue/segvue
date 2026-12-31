import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { keptWatch, type PageToHub, type SessionToViewer } from '../src/lib/net-watch';
import { OUTBOUND, outbound } from '../src/lib/outbound';
import { PageWatcher } from '../src/lib/page-watch';
import { FakeVideo, fakeDocument } from './fake-video';

const SECRET = 'SECRET';
const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({ url, status: 200, mimeType: '', startedAt: 1_000_000, time: 100, timings: { send: 1, wait: 40, receive: 59 }, bytes: 1000, ...over });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('what the page watch sends out', () => {
  it('cuts every address on every channel, whatever field holds it', () => {
    const viewer = outbound('viewer', {
      type: 'net',
      view: { replace: true, added: [{ id: 1, url: `https://cdn.example/a/1.ts?token=${SECRET}#f` }] as never, firstRequestId: 1, summary: {} as never, manifests: [{ url: `https://cdn.example/m.m3u8?token=${SECRET}` }] as never },
    } as SessionToViewer);
    expect(JSON.stringify(viewer)).not.toContain(SECRET);
    expect((viewer as { view: { added: Array<{ url: string }> } }).view.added[0]!.url).toBe('https://cdn.example/a/1.ts');
    // Text that quotes an address loses only the query; words with a question mark stay.
    expect(outbound('popupReport', { text: `See https://cdn.example/x.m3u8?k=${SECRET} now`, q: 'Is it live? yes', rel: `seg_1.ts?token=${SECRET}` })).toEqual({ text: 'See https://cdn.example/x.m3u8 now', q: 'Is it live? yes', rel: 'seg_1.ts' });
  });

  it('keeps whole only the playlist addresses a start carries to the background, which fetches them again', () => {
    const seed = [`https://cdn.example/l/master.m3u8?token=${SECRET}`];
    const order = { id: 'w1', patterns: ['https://cdn.example/*'], since: 0, seed };
    const net = outbound('background', { type: 'net', order } as PageToHub) as { order: { seed: string[] } };
    expect(net.order.seed).toEqual(seed);
    // The same field under another message type, or anything else, is cut.
    const report = outbound('background', { type: 'report', report: { page: `https://site.example/w?s=${SECRET}`, seed } } as never);
    expect(JSON.stringify(report)).not.toContain(SECRET);
    expect(Object.values(OUTBOUND).flatMap((c) => c.whole)).toEqual(['net.order.seed']);
  });

  it('carries no secret from a page, its requests and its playlists on any channel but that one (41.3)', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 3;
    v.bufferEnd = 20;
    let t = 0;
    const w = new PageWatcher({ doc: fakeDocument([v]), location: () => `https://site.example/watch?session=${SECRET}`, now: () => t, wallClock: () => 1_000_000 + t, send: () => undefined });
    w.start();
    w.startNetwork('w1');
    const content = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\n720p.m3u8?token=${SECRET}\n`;
    w.addRequest(req(`https://cdn.example/l/master.m3u8?token=${SECRET}`, { content }), 'w1');
    w.addRequest(req(`https://cdn.example/l/720p.m3u8?token=${SECRET}`, { content: `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg_1.ts?token=${SECRET}\n` }), 'w1');
    w.addRequest(req(`https://cdn.example/l/seg_1.ts?token=${SECRET}`, { status: 404 }), 'w1');
    t += 2000;
    vi.advanceTimersByTime(2000);
    const sent: unknown[] = [];
    // Before the contract the raw view carried the token; through it, nothing does.
    const raw: SessionToViewer[] = [];
    w.attachViewer((m) => {
      raw.push(m);
      sent.push(outbound('viewer', m));
    });
    expect(JSON.stringify(raw)).toContain(SECRET);
    sent.push(outbound('popupReport', w.shareReport()));
    sent.push(outbound('popupStatus', { stopped: false, phase: 'on', net: keptWatch({ id: 'w1', patterns: ['https://cdn.example/*'], since: 0, seed: [] } as never), endedAt: null, report: w.current() }));
    sent.push(outbound('background', { type: 'report', report: w.current()! }));
    expect(sent.length).toBeGreaterThan(5);
    expect(JSON.stringify(sent)).not.toContain(SECRET);
    // The rows keep their addresses, without the query.
    const net = sent.find((m) => (m as { type: string }).type === 'net') as { view: { added: Array<{ url: string }>; manifests: Array<{ url: string }> } };
    expect(net.view.manifests.map((m) => m.url)).toEqual(expect.arrayContaining(['https://cdn.example/l/master.m3u8', 'https://cdn.example/l/720p.m3u8']));
    expect(net.view.added.map((r) => r.url)).toContain('https://cdn.example/l/seg_1.ts');
    w.stop();
  });

  it('is the only way out of the page watch: every send in its entry script goes through outbound()', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../entrypoints/page-watch.ts'), 'utf8');
    const sends = [...src.matchAll(/\b(postMessage|sendResponse)\(([^)]*)/g)];
    expect(sends.length).toBeGreaterThanOrEqual(4);
    for (const m of sends) expect(m[2]!.trimStart(), m[0]).toMatch(/^outbound\(/);
  });
});
