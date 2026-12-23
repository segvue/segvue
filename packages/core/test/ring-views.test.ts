import { describe, expect, it } from 'vitest';
import { Aggregator, NetworkModel, RingBuffer, setCapped, type NetRequest, type RawEvent } from '../src';

describe('RingBuffer', () => {
  it('drops the oldest item past its capacity and keeps order', () => {
    const ring = new RingBuffer<number>(3);
    for (const n of [1, 2, 3]) expect(ring.push(n)).toBeUndefined();
    expect(ring.push(4)).toBe(1);
    expect(ring.toArray()).toEqual([2, 3, 4]);
    expect(ring.first()).toBe(2);
    expect(ring.last()).toBe(4);
    expect(ring.at(3)).toBeUndefined();
  });
});

describe('setCapped', () => {
  it('keeps the newest keys and refreshes updated ones', () => {
    const map = new Map<string, number>();
    setCapped(map, 'a', 1, 2);
    setCapped(map, 'b', 2, 2);
    setCapped(map, 'a', 3, 2);
    setCapped(map, 'c', 4, 2);
    expect([...map.keys()]).toEqual(['a', 'c']);
  });
});

const segment = (t: number, kind: 'main' | 'audio' = 'main'): RawEvent => ({
  type: 'segment',
  t,
  kind,
  level: 0,
  duration: 4,
  bytes: 500_000,
  tRequest: t - 1000,
  tFirstByte: t - 900,
  tEnd: t,
});

describe('Aggregator.view', () => {
  it('leaves out the parts that did not change since the last view', () => {
    const agg = new Aggregator();
    agg.push([{ type: 'ladder', t: 0, renditions: [{ index: 0, kind: 'main', bitrate: 1e6 }] }, segment(2000)]);
    const first = agg.view(null);
    expect(first.ladder).toHaveLength(1);
    expect(first.segments?.t).toEqual([2]);
    const sent = agg.partVersions;
    agg.push([{ type: 'sample', t: 2500, position: 1, bufferAhead: 8, playing: true, levelBitrate: 1e6, bwEstimate: 0 }]);
    const next = agg.view(sent);
    expect(next.ladder).toBeUndefined();
    expect(next.segments).toBeUndefined();
    expect(next.samples).toEqual({ t: [2.5], latency: [null], levelMbps: [1], estimateMbps: [null], bufferAhead: [8] });
  });

  it('charts video and muxed segments only', () => {
    const agg = new Aggregator();
    agg.push([segment(1000), segment(1100, 'audio')]);
    expect(agg.view(null).segments?.t).toEqual([1]);
  });

  it('keeps at most maxPoints in each series', () => {
    const agg = new Aggregator({ maxPoints: 2 });
    agg.push([segment(1000), segment(2000), segment(3000)]);
    expect(agg.snapshot().segments.map((s) => s.t)).toEqual([2000, 3000]);
  });
});

const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({
  url,
  status: 200,
  mimeType: '',
  startedAt: 1_000_000,
  time: 100,
  timings: { send: 1, wait: 40, receive: 59 },
  bytes: 1000,
  ...over,
});

describe('NetworkModel.view', () => {
  it('sends only requests added since the last view', () => {
    const net = new NetworkModel({ maxRequests: 3 });
    net.push([req('https://a/1.ts'), req('https://a/2.ts')]);
    const first = net.view(null);
    expect(first.replace).toBe(true);
    expect(first.added.map((r) => r.url)).toEqual(['https://a/1.ts', 'https://a/2.ts']);
    const sent = net.sent;
    net.push([req('https://a/3.ts'), req('https://a/4.ts')]);
    const next = net.view(sent);
    expect(next.replace).toBe(false);
    expect(next.added.map((r) => r.url)).toEqual(['https://a/3.ts', 'https://a/4.ts']);
    expect(next.firstRequestId).toBe(first.added[1]?.id);
    expect(next.manifests).toBeUndefined();
  });

  it('sends manifests when they change and after a reset', () => {
    const net = new NetworkModel();
    net.push([req('https://a/master.m3u8', { content: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8' })]);
    const sent = net.sent;
    expect(net.view(sent).manifests).toBeUndefined();
    net.reset();
    expect(net.view(sent).manifests).toEqual([]);
  });

  it('skips a malformed entry without losing the rest', () => {
    const net = new NetworkModel();
    const bad = { ...req('https://a/1.ts'), timings: null } as unknown as NetRequest;
    expect(net.push([bad, req('https://a/2.ts')])).toBe(1);
    expect(net.snapshot().requests.map((r) => r.url)).toEqual(['https://a/2.ts']);
  });
});
