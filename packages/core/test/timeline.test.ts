import { describe, expect, it } from 'vitest';
import { Aggregator, timelineCsv, timelineProblems, type RawEvent } from '../src';

const session: RawEvent = { type: 'session', t: 0, url: 'https://cdn.example/master.m3u8', protocol: 'hls', engine: 'hls.js' };

const seg = (sn: number, start: number, opts: Partial<Extract<RawEvent, { type: 'segment' }>> = {}): RawEvent => ({
  type: 'segment',
  t: 1000 + sn * 100,
  kind: 'main',
  level: 1,
  duration: 4,
  bytes: 1000,
  tRequest: 900 + sn * 100,
  tFirstByte: 920 + sn * 100,
  tEnd: 1000 + sn * 100,
  start,
  sn,
  url: `https://cdn.example/v/${sn}.ts?token=secret`,
  ...opts,
});

describe('segment timeline', () => {
  it('places segments on the media timeline and finds holes between segments that follow on', () => {
    const agg = new Aggregator();
    agg.push([session, seg(10, 40), seg(11, 44), seg(12, 48.5)]);
    const view = agg.view(null);
    expect(view.timeline?.map((e) => [e.sn, e.start, e.status])).toEqual([
      [10, 40, 'ok'],
      [11, 44, 'ok'],
      [12, 48.5, 'ok'],
    ]);
    expect(view.timeline?.[2]?.gapBefore).toBeCloseTo(0.5);
    expect(view.timeline?.[1]?.gapBefore).toBeNull();
    expect(view.timeline?.[0]?.ttfbMs).toBe(20);
  });

  it('keeps no hole across a jump in numbers, as after a seek', () => {
    const agg = new Aggregator();
    agg.push([session, seg(10, 40), seg(30, 120)]);
    expect(agg.view(null).timeline?.[1]?.gapBefore).toBeNull();
  });

  it('records failed and abandoned requests beside the ones that replaced them', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      { type: 'segmentAbandoned', t: 1500, kind: 'main', level: 2, bytes: 10, tRequest: 1000, tEnd: 1500, reason: 'failed', start: 40, duration: 4, sn: 10, url: 'https://cdn.example/v/10.ts', status: 503 },
      seg(10, 40),
    ]);
    const entries = agg.view(null).timeline ?? [];
    expect(entries.map((e) => [e.status, e.level, e.httpStatus])).toEqual([
      ['failed', 2, 503],
      ['ok', 1, null],
    ]);
  });

  it('sends only the new entries once the page holds the earlier ones', () => {
    const agg = new Aggregator();
    agg.push([session, seg(1, 0)]);
    const first = agg.view(null);
    const sent = agg.partVersions;
    agg.push([seg(2, 4)]);
    const next = agg.view(sent);
    expect(first.timeline).toHaveLength(1);
    expect(next.timeline).toBeUndefined();
    expect(next.timelineDelta).toEqual({ drop: 0, add: [expect.objectContaining({ sn: 2 })] });
  });

  it('keeps stalls with their media position and length', () => {
    const agg = new Aggregator();
    agg.push([session, seg(1, 0), { type: 'stallStart', t: 2000, position: 3.5 }, { type: 'stallEnd', t: 3800, position: 3.5 }]);
    expect(agg.view(null).stalls).toEqual([{ t: 2000, position: 3.5, durationMs: 1800 }]);
  });

  it('times the steps to the first frame and marks what the stream lacks', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      { type: 'manifest', t: 180, tRequest: 0 },
      { type: 'playlist', t: 330, key: 'level:1', live: false, targetDuration: 4, tRequest: 190 },
      { type: 'segment', t: 455, kind: 'main', level: 1, duration: null, bytes: 500, tRequest: 345, tFirstByte: 360, tEnd: 455 },
      { type: 'playRequest', t: 560 },
      seg(1, 0, { tRequest: 460, tFirstByte: 480, tEnd: 1080, t: 1080 }),
      { type: 'startup', t: 1240 },
    ]);
    const steps = agg.view(null).waterfall ?? [];
    expect(steps.map((s) => [s.id, s.start, s.end, s.none ?? false])).toEqual([
      ['manifest', 0, 180, false],
      ['playlist', 190, 330, false],
      ['license', null, null, true],
      ['init', 345, 455, false],
      ['firstVideo', 460, 1080, false],
      ['playRequest', 560, 560, false],
      ['firstFrame', 1240, 1240, false],
    ]);
  });

  it('lists problems in media order and exports the visible range without tokens', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      seg(10, 40),
      seg(11, 44.5),
      { type: 'segmentAbandoned', t: 1500, kind: 'main', level: 2, bytes: 10, tRequest: 1000, tEnd: 1500, reason: 'aborted', start: 52, duration: 4, sn: 13 },
      { type: 'stallStart', t: 3000, position: 47 },
    ]);
    const view = agg.view(null);
    const problems = timelineProblems(view.timeline ?? [], view.stalls ?? []);
    expect(problems.map((p) => [p.kind, p.at])).toEqual([
      ['gap', 44],
      ['stall', 47],
      ['aborted', 52],
    ]);
    const csv = timelineCsv(view.timeline ?? [], 43, 50).text.trim().split('\r\n');
    expect(csv).toHaveLength(3);
    expect(csv[1]).toContain('https://cdn.example/v/10.ts');
    expect(csv.join('\n')).not.toContain('secret');
    expect(timelineCsv(view.timeline ?? [], 43, 50, true).text).toContain('token=secret');
  });
  it('gives each segment the headroom the summary counts, none for a segment read while being made', () => {
    const agg = new Aggregator();
    // 2 s of media in 1.9 s: a chunked LL-DASH segment waits for the encoder, a plain one doesn't.
    agg.push([session, seg(1, 2, { duration: 2, tRequest: 0, tFirstByte: 20, tEnd: 1900, chunked: true }), seg(2, 4, { duration: 2, tRequest: 2000, tFirstByte: 2020, tEnd: 2500 })]);
    const timeline = agg.view(null).timeline ?? [];
    expect(timeline.map((e) => e.headroom)).toEqual([null, 4]);
    expect(agg.summary().minHeadroom).toBe(4);
  });
});
