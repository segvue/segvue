import { describe, expect, it } from 'vitest';
import { elapsedOf, NetworkModel, observedOf, Session, widen, type NetRequest, type RawEvent, type Span } from '../src';
import { LiveTracker } from '../src/live-tracker';

const req = (url: string, startedAt: number, time: number): NetRequest => ({
  url,
  status: 200,
  mimeType: '',
  startedAt,
  time,
  timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 40, receive: Math.max(0, time - 41) },
  bytes: 100_000,
});

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

/** A small deterministic random source, so a failure can be run again. */
function random(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

describe('an observation window (42.2)', () => {
  it('widens to the earliest start and the latest end, whatever the order', () => {
    const items: Array<[number, number]> = [[1_000, 7_000], [5_000, 5_100], [3_000, 3_000], [6_000, 9_500]];
    const fold = (order: Array<[number, number]>) => order.reduce<Span | null>((w, [s, e]) => widen(w, s, e), null);
    for (const order of permutations(items)) expect(fold(order)).toEqual({ start: 1_000, end: 9_500 });
    // Taking in the same thing again changes nothing.
    const w = fold(items);
    expect(widen(w, 5_000, 5_100)).toEqual(w);
    expect(observedOf(w)).toEqual({ startedAt: 1_000, spanMs: 8_500 });
    expect(observedOf(null)).toBeNull();
  });

  it('is the same however requests made side by side finish: the window, every row and the export', () => {
    const rnd = random(42);
    for (let round = 0; round < 40; round += 1) {
      const reqs = Array.from({ length: 5 }, (_, i) => req(`https://cdn.example/s${i}.ts`, 1_000_000 + Math.floor(rnd() * 10_000), 50 + Math.floor(rnd() * 6_000)));
      const read = (order: NetRequest[]) => {
        const s = new Session();
        for (const r of order) s.addRequests([r]);
        const view = s.networkView();
        const rows = Object.fromEntries((view.added ?? []).map((row) => [row.url, row.at]));
        const csv = s.requestsCsv().text.split('\r\n').slice(1).sort();
        return { observed: view.observed, rows, csv };
      };
      const first = read(reqs);
      const start = Math.min(...reqs.map((r) => r.startedAt));
      const end = Math.max(...reqs.map((r) => r.startedAt + r.time));
      expect(first.observed).toEqual({ startedAt: start, spanMs: end - start });
      // Every row is at or after the window's start: no request shows before the observation began.
      for (const line of first.csv) expect(Number(line.split(',')[0])).toBeGreaterThanOrEqual(0);
      for (const order of permutations(reqs)) expect(read(order)).toEqual(first);
    }
  });

  it('the two requests of 42.2: the later-starting one arriving first no longer cuts the window', () => {
    const a = req('https://cdn.example/a.ts', 1_000, 6_000);
    const b = req('https://cdn.example/b.ts', 5_000, 100);
    for (const order of [[a, b], [b, a]]) {
      const model = new NetworkModel();
      for (const r of order) model.push([r]);
      expect(model.observed).toEqual({ startedAt: 1_000, spanMs: 6_000 });
      expect(model.snapshot().requests.map((r) => r.at).sort()).toEqual([1_000, 5_000]);
      model.reset();
      expect(model.observed).toBeNull();
    }
  });

  it('a playlist copy read for what it declares widens nothing', () => {
    const model = new NetworkModel();
    model.push([req('https://cdn.example/s.ts', 5_000, 100)]);
    model.push([{ ...req('https://cdn.example/v.m3u8', 1_000, 9_000), seed: true, content: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\ns.ts\n' }]);
    expect(model.observed).toEqual({ startedAt: 5_000, spanMs: 100 });
  });
});

describe('a live playlist loaded side by side', () => {
  it('drops a load older than the newest seen, so it reads as neither a reset nor a stall', () => {
    const live = new LiveTracker();
    live.observe(10_000, 'p', 100, 105, 4);
    expect(live.observe(4_000, 'p', 98, 103, 4)).toEqual([]);
    expect(live.figures()).toMatchObject({ playlistResetCount: 0, playlistStallCount: 0, maxNoNewSegmentMs: null });
    // In start order, the same two loads are an ordinary step forward.
    const ordered = new LiveTracker();
    ordered.observe(4_000, 'p', 98, 103, 4);
    expect(ordered.observe(10_000, 'p', 100, 105, 4)).toEqual([]);
    expect(ordered.figures()).toMatchObject({ playlistResetCount: 0, playlistStallCount: 0 });
  });
});

describe('the elapsed time of a report (42.3)', () => {
  it('runs from the earliest start to the latest end of the windows with a start, gaps included', () => {
    expect(elapsedOf([{ startedAt: 1_000, spanMs: 4_000 }, { startedAt: 4_000, spanMs: 3_000 }])).toEqual({ startedAt: 1_000, elapsedMs: 6_000 });
    // Apart: the gap between them counts.
    expect(elapsedOf([{ startedAt: 1_000, spanMs: 1_000 }, { startedAt: 9_000, spanMs: 1_000 }])).toEqual({ startedAt: 1_000, elapsedMs: 9_000 });
    // A window with no start says how long, not when: it isn't placed.
    expect(elapsedOf([{ startedAt: null, spanMs: 60_000 }, { startedAt: 4_000, spanMs: 3_000 }])).toEqual({ startedAt: 4_000, elapsedMs: 3_000 });
    expect(elapsedOf([{ startedAt: null, spanMs: 60_000 }, null])).toBeNull();
  });

  it('takes in every reading of a session: playback 1–5 s and requests 4–7 s give 1–7 s', () => {
    const s = new Session();
    s.addEvents([
      { type: 'session', t: 0, url: 'https://cdn.example/l.m3u8', protocol: 'hls', engine: 'hls.js', wallStart: 1_000 } as RawEvent,
      { type: 'track', t: 4_000, phase: 'list', kind: 'audio', count: 1 },
    ]);
    s.addRequests([req('https://cdn.example/c.ts', 4_000, 3_000)]);
    const r = s.shareReport({ source: 'page', engine: 'page', choice: 'auto', playback: true, network: true });
    expect(r.readings.map((x) => x.observed)).toEqual([{ startedAt: 1_000, spanMs: 4_000 }, { startedAt: 4_000, spanMs: 3_000 }]);
    expect([r.startedAt, r.elapsedMs]).toEqual([1_000, 6_000]);
    // Every reading's window lies inside the elapsed time.
    for (const w of r.readings.map((x) => x.observed!)) {
      expect(w.startedAt!).toBeGreaterThanOrEqual(r.startedAt!);
      expect(w.startedAt! + w.spanMs).toBeLessThanOrEqual(r.startedAt! + r.elapsedMs!);
    }
  });
});
