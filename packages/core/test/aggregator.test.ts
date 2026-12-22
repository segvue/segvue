import { describe, expect, it } from 'vitest';
import { Aggregator, type RawEvent } from '../src';

const session: RawEvent = {
  type: 'session',
  t: 0,
  url: 'https://example.com/master.m3u8',
  protocol: 'hls',
  engine: 'hls.js',
};

function segment(tRequest: number, downloadMs: number, duration: number | null, bytes: number): RawEvent {
  return {
    type: 'segment',
    t: tRequest + downloadMs,
    kind: 'main',
    level: 0,
    duration,
    bytes,
    tRequest,
    tFirstByte: tRequest + 50,
    tEnd: tRequest + downloadMs,
    bwEstimate: 5_000_000,
  };
}

describe('Aggregator', () => {
  it('computes throughput, headroom and summary from segments', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      // 4 s segment, 1 MB, downloaded in 1 s -> 8 Mbps, headroom 4
      segment(1000, 1000, 4, 1_000_000),
      // 4 s segment, 1 MB, downloaded in 2 s -> 4 Mbps, headroom 2
      segment(3000, 2000, 4, 1_000_000),
      // init segment: counted in bytes but not in media stats
      segment(0, 100, null, 1_000),
    ]);
    const snap = agg.snapshot();
    expect(snap.segments).toHaveLength(3);
    expect(snap.segments[0]?.throughputBps).toBeCloseTo(8_000_000);
    expect(snap.segments[0]?.headroom).toBeCloseTo(4);
    expect(snap.segments[2]?.headroom).toBeNull();
    expect(snap.summary.segmentCount).toBe(3);
    expect(snap.summary.totalBytes).toBe(2_001_000);
    // 16 Mbit over 3 s
    expect(snap.summary.avgThroughputBps).toBeCloseTo(16_000_000 / 3);
    expect(snap.summary.medianTtfbMs).toBe(50);
    expect(snap.summary.minHeadroom).toBeCloseTo(2);
  });

  it('logs segments that download slower than playback', () => {
    const agg = new Aggregator();
    agg.push([session, segment(0, 5000, 4, 500_000)]);
    const log = agg.snapshot().log;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: 'lowHeadroom', headroom: 0.8 });
  });

  it('tracks stalls with their duration', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      { type: 'startup', t: 800 },
      { type: 'stallStart', t: 10_000, position: 9.5 },
    ]);
    expect(agg.snapshot().stalled).toBe(true);
    agg.push([
      // a second start while stalled is ignored
      { type: 'stallStart', t: 10_500, position: 9.5 },
      { type: 'stallEnd', t: 12_000, position: 9.5 },
    ]);
    const snap = agg.snapshot();
    expect(snap.stalled).toBe(false);
    expect(snap.summary.startupMs).toBe(800);
    expect(snap.summary.stallCount).toBe(1);
    expect(snap.summary.totalStallMs).toBe(2000);
    expect(snap.log).toEqual([{ kind: 'stall', t: 10_000, position: 9.5, durationMs: 2000 }]);
  });

  it('does not count the first level selection as a switch', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      {
        type: 'ladder',
        t: 10,
        renditions: [
          { index: 0, kind: 'main', bitrate: 800_000, height: 360 },
          { index: 1, kind: 'main', bitrate: 3_000_000, height: 720 },
        ],
      },
      { type: 'levelSwitch', t: 100, kind: 'main', to: 0 },
      { type: 'levelSwitch', t: 5000, kind: 'main', to: 1 },
      { type: 'levelSwitch', t: 5100, kind: 'main', to: 1 },
    ]);
    const snap = agg.snapshot();
    expect(snap.summary.switchCount).toBe(1);
    expect(snap.currentLevel.main).toBe(1);
    expect(snap.ladder[0]?.bitrate).toBe(3_000_000);
    expect(snap.log.at(-1)).toMatchObject({ kind: 'switch', from: 0, to: 1, bitrate: 3_000_000 });
  });

  it('counts errors and fatal errors', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      { type: 'error', t: 1, fatal: false, category: 'networkError', code: 'fragLoadError' },
      { type: 'error', t: 2, fatal: true, category: 'mediaError', code: 'bufferAppendError' },
    ]);
    const { summary } = agg.snapshot();
    expect(summary.errorCount).toBe(2);
    expect(summary.fatalErrorCount).toBe(1);
  });

  it('caps series length but keeps running totals', () => {
    const agg = new Aggregator({ maxPoints: 2 });
    agg.push([session]);
    for (let i = 0; i < 5; i += 1) agg.push([segment(i * 1000, 500, 2, 1000)]);
    const snap = agg.snapshot();
    expect(snap.segments).toHaveLength(2);
    expect(snap.segments[0]?.t).toBe(3500);
    expect(snap.summary.segmentCount).toBe(5);
  });

  it('starts over on a new session', () => {
    const agg = new Aggregator();
    agg.push([session, segment(0, 500, 2, 1000), { type: 'stallStart', t: 600, position: 1 }]);
    agg.push([{ ...session, t: 0, url: 'https://example.com/other.mpd', protocol: 'dash' } as RawEvent]);
    const snap = agg.snapshot();
    expect(snap.session?.protocol).toBe('dash');
    expect(snap.segments).toHaveLength(0);
    expect(snap.summary.stallCount).toBe(0);
    expect(snap.stalled).toBe(false);
  });
});
