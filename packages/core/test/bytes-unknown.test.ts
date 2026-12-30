import { describe, expect, it } from 'vitest';
import { NetworkModel, type NetRequest } from '../src';

const seg = (i: number, over: Partial<NetRequest> = {}): NetRequest => ({
  url: `https://cdn.example/live/seg_${i}.ts`,
  status: 200,
  mimeType: 'video/mp2t',
  startedAt: 1_000_000 + i * 2000,
  time: 500,
  timings: { blocked: 0, send: 0, wait: 100, receive: 400 },
  bytes: 1_000_000,
  ...over,
});

describe('requests whose size is not reported', () => {
  it('count for first byte, not for throughput', () => {
    const m = new NetworkModel();
    m.push([seg(0, { bytes: 0, bytesUnknown: true }), seg(1, { bytes: 0, bytesUnknown: true })]);
    const s = m.summary();
    expect(s.segmentCount).toBe(2);
    expect(s.medianTtfbMs).toBe(100);
    expect(s.avgThroughputBps).toBeNull();
    expect(m.snapshot().requests.map((r) => r.throughputBps)).toEqual([null, null]);
  });

  it('leave the throughput of the known ones as it was', () => {
    const known = new NetworkModel();
    known.push([seg(0), seg(1)]);
    const mixed = new NetworkModel();
    mixed.push([seg(0), seg(1), seg(2, { bytes: 0, bytesUnknown: true })]);
    expect(mixed.summary().avgThroughputBps).toBe(known.summary().avgThroughputBps);
  });
});
