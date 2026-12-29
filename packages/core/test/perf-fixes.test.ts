import { describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator';
import { applyColumnsDelta, sampleColumns, segmentColumns } from '../src/columns';
import { NetworkModel } from '../src/network';
import { RingBuffer } from '../src/ring';
import type { PlayerView, SampleColumns, SegmentColumns, ViewSent } from '../src/types';

/** Small seeded generator, so a failing case can be run again. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const empty = () => ({ samples: { t: [], latency: [], levelMbps: [], estimateMbps: [], bufferAhead: [] } as SampleColumns, segments: { t: [], downloadMs: [], headroom: [] } as SegmentColumns });

/** What the page does with a view's chart parts. */
function applyCharts(page: ReturnType<typeof empty>, view: PlayerView) {
  if (view.samples) page.samples = view.samples;
  else if (view.samplesDelta) page.samples = applyColumnsDelta(page.samples, view.samplesDelta);
  if (view.segments) page.segments = view.segments;
  else if (view.segmentsDelta) page.segments = applyColumnsDelta(page.segments, view.segmentsDelta);
}

describe('RingBuffer counters', () => {
  it('counts every push and returns the newest items in order', () => {
    const ring = new RingBuffer<number>(3);
    for (let i = 1; i <= 5; i += 1) ring.push(i);
    expect(ring.total).toBe(5);
    expect(ring.newest(2)).toEqual([4, 5]);
    expect(ring.newest(9)).toEqual([3, 4, 5]);
    expect(ring.newest(0)).toEqual([]);
  });
});

describe('chart deltas', () => {
  it('build the same columns as the whole series, through wraps and resets (300 runs)', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const r = rng(seed);
      const agg = new Aggregator({ maxPoints: 5 + Math.floor(r() * 40) });
      const session = () => agg.push([{ type: 'session', t: 0, url: 'https://a.example/m.m3u8', protocol: 'hls', engine: '' } as never]);
      session();
      let page = empty();
      let sent: ViewSent | null = null;
      let t = 0;
      for (let step = 0; step < 300; step += 1) {
        const roll = r();
        t += 50 + Math.floor(r() * 500);
        if (roll < 0.45) agg.push([{ type: 'sample', t, position: t / 1000, bufferAhead: r() * 10, playing: true, levelBitrate: 1e6, bwEstimate: 2e6 } as never]);
        else if (roll < 0.9) {
          const kind = r() < 0.4 ? 'audio' : r() < 0.1 ? 'subtitle' : 'main';
          agg.push([{ type: 'segment', t, kind, level: 0, duration: 2, bytes: 1000, tRequest: t - 100, tFirstByte: t - 90, tEnd: t } as never]);
        } else if (roll < 0.92) {
          session();
          t = 0;
        }
        if (r() < 0.35) {
          const view = agg.view(sent);
          sent = agg.partVersions;
          applyCharts(page, view);
          const snap = agg.snapshot();
          expect(page.samples, `seed ${seed} step ${step}`).toEqual(sampleColumns(snap.samples));
          expect(page.segments, `seed ${seed} step ${step}`).toEqual(segmentColumns(snap.segments));
        }
        if (r() < 0.01) {
          // A new worker or a lost page: the next view sends everything.
          sent = null;
          page = empty();
        }
      }
    }
    // 300 seeded runs: a slower CI machine (Windows) needs more than the default 5 s.
  }, 30_000);

  it('sends only the new points once the page holds the earlier ones', () => {
    const agg = new Aggregator();
    agg.push([{ type: 'session', t: 0, url: 'https://a.example/m.m3u8', protocol: 'hls', engine: '' } as never]);
    for (let t = 500; t <= 600_000; t += 500) agg.push([{ type: 'sample', t, position: t / 1000, bufferAhead: 5, playing: true, levelBitrate: 1e6, bwEstimate: 2e6 } as never]);
    const first = agg.view(null);
    expect(first.samples?.t.length).toBe(1200);
    const sent = agg.partVersions;
    agg.push([{ type: 'sample', t: 600_500, position: 600.5, bufferAhead: 5, playing: true, levelBitrate: 1e6, bwEstimate: 2e6 } as never]);
    const next = agg.view(sent);
    expect(next.samples).toBeUndefined();
    expect(next.samplesDelta).toEqual({ drop: 0, add: expect.objectContaining({ t: [600.5] }) });
    expect(JSON.stringify(next.samplesDelta).length).toBeLessThan(200);
  });
});

describe('DevTools manifest bodies', () => {
  const push = (net: NetworkModel, url: string, content: string, at: number) =>
    net.push([{ url, status: 200, mimeType: 'application/dash+xml', startedAt: at, time: 10, timings: { blocked: 0, dns: -1, connect: -1, ssl: -1, send: 1, wait: 5, receive: 4 }, bytes: content.length, content }] as never);

  it('keep within a total size, dropping the oldest first', () => {
    const net = new NetworkModel();
    const body = '<MPD>' + 'x'.repeat(3_000_000) + '</MPD>';
    for (let i = 1; i <= 20; i += 1) push(net, `https://a.example/m.mpd?v=${i}`, body, 1e6 + i * 1000);
    expect(net.keptBodyChars).toBeLessThanOrEqual(16_000_000);
    expect(net.bodyFor('https://a.example/m.mpd?v=1')).toBeUndefined();
    expect(net.bodyFor('https://a.example/m.mpd?v=20')).toBe(body);
  });

  it('keep none larger than the whole budget, and count a replaced body once', () => {
    const net = new NetworkModel();
    push(net, 'https://a.example/huge.mpd', '<MPD>' + 'x'.repeat(16_000_001) + '</MPD>', 1e6);
    expect(net.bodyFor('https://a.example/huge.mpd')).toBeUndefined();
    push(net, 'https://a.example/m.mpd', '<MPD>a</MPD>', 1e6 + 1);
    push(net, 'https://a.example/m.mpd', '<MPD>bb</MPD>', 1e6 + 2);
    expect(net.keptBodyChars).toBe('<MPD>bb</MPD>'.length);
  });
});

describe('AES-128 key count', () => {
  it('counts each key once and stays bounded when keys rotate', () => {
    const agg = new Aggregator();
    agg.push([{ type: 'session', t: 0, url: 'https://a.example/m.m3u8', protocol: 'hls', engine: '' } as never]);
    const events = [];
    for (let i = 0; i < 2000; i += 1) {
      events.push({ type: 'drm', t: i * 10, phase: 'keyFile', durationMs: 20, url: `https://a.example/k${i}.key` });
      events.push({ type: 'drm', t: i * 10 + 5, phase: 'keyFile', durationMs: 1, url: `https://a.example/k${i}.key` });
    }
    agg.push(events as never);
    expect(agg.summary().keyFileCount).toBe(2000);
  });
});
