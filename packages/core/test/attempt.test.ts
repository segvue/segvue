import { describe, expect, it } from 'vitest';
import { Aggregator, problemCount, recoveredBy, timelineProblems, type RawEvent } from '../src';
import { sameSegment } from '../src/attempt';

const URL_ = 'https://cdn.example/v/s.ts';

/** A failed HLS download, hls.js's error report for it, then a later download, through the real Aggregator. */
function failThenLoad(failed: { sn: number | null; start: number | null; part?: boolean }, later: { sn: number | null; start: number; part?: boolean }) {
  const agg = new Aggregator();
  const ev: RawEvent[] = [
    { type: 'session', t: 0, url: 'https://cdn.example/v/index.m3u8', protocol: 'hls', engine: 'hls.js' },
    { type: 'segmentAbandoned', t: 1000, kind: 'main', level: 2, bytes: 0, tRequest: 800, tEnd: 1000, reason: 'failed', start: failed.start, duration: 4, sn: failed.sn, url: URL_, status: 503, ...(failed.part ? { part: true } : {}) },
    { type: 'error', t: 1000, fatal: false, category: 'networkError', code: 'fragLoadError', url: URL_, status: 503 },
    { type: 'segment', t: 1900, kind: 'main', level: 2, duration: 4, bytes: 1000, tRequest: 1300, tFirstByte: 1380, tEnd: 1900, bwEstimate: 1e7, start: later.start, sn: later.sn, ...(later.part ? { part: true } : {}) },
  ];
  agg.push(ev);
  const entries = (agg as unknown as { timeline: { entries: { toArray(): import('../src').TimelineEntry[] } } }).timeline.entries.toArray();
  const failedEntry = entries.find((e) => e.status !== 'ok');
  return { errors: agg.summary().errorCount, recovered: failedEntry ? recoveredBy(failedEntry, entries) !== null : null, problems: problemCount(timelineProblems(entries, [])) };
}

describe('one rule ties a retry to its failed attempt (EVALUATION 23.1)', () => {
  const cases: [string, Parameters<typeof failThenLoad>[0], Parameters<typeof failThenLoad>[1], boolean][] = [
    ['same number, same place', { sn: 6, start: 24 }, { sn: 6, start: 24 }, true],
    ['same number across the rounding edge', { sn: 6, start: 24.49 }, { sn: 6, start: 24.51 }, true],
    ['no number, same place', { sn: null, start: 24 }, { sn: null, start: 24 }, true],
    ['same number a second apart', { sn: 6, start: 24 }, { sn: 6, start: 25 }, false],
    ['another number', { sn: 6, start: 24 }, { sn: 7, start: 24 }, false],
    ['no number, a little apart', { sn: null, start: 24 }, { sn: null, start: 24.1 }, false],
    ['a part retried', { sn: 6, start: 24.33, part: true }, { sn: 6, start: 24.33, part: true }, true],
    ['the next part of the same segment', { sn: 6, start: 24, part: true }, { sn: 6, start: 24.33, part: true }, false],
    ['a failed part, then the whole segment', { sn: 6, start: 24, part: true }, { sn: 6, start: 24 }, false],
  ];
  for (const [name, failed, later, tied] of cases) {
    it(`${name}: timeline and error count agree`, () => {
      const r = failThenLoad(failed, later);
      expect(r.recovered).toBe(tied);
      expect(r.errors).toBe(tied ? 0 : 1);
      // The timeline's count says what the error count says: a retry that worked is listed, not counted.
      expect(r.problems).toBe(r.errors);
    });
  }

  it('a failure with no position stays an error', () => {
    expect(failThenLoad({ sn: 6, start: null }, { sn: 6, start: 24 }).errors).toBe(1);
  });

  it('the rule is symmetric and needs the same kind', () => {
    const a = { kind: 'main', sn: 3, start: 10 };
    expect(sameSegment(a, { ...a, start: 10.9 })).toBe(true);
    expect(sameSegment({ ...a, start: 10.9 }, a)).toBe(true);
    expect(sameSegment(a, { ...a, kind: 'audio' })).toBe(false);
  });
});

describe('timeline range count (EVALUATION 23.1)', () => {
  it('a range counts problems by the same rule as the whole session', async () => {
    const { problemCount, problemCountBetween, timelineProblems } = await import('../src');
    const stall = { t: 5000, position: 12, durationMs: 100 } as unknown as import('../src').TimelineStall;
    const problems = timelineProblems([], [stall], { tinyStalls: true });
    expect(problems).toHaveLength(1);
    expect(problemCount(problems)).toBe(0);
    expect(problemCountBetween(problems, 0, 60)).toBe(0);
    const counted = timelineProblems([], [stall]);
    expect(problemCountBetween(counted, 0, 60)).toBe(1);
    expect(problemCountBetween(counted, 13, 60)).toBe(0);
  });
});

describe('the panel picks live limits for a live stream (re-review of 1.2.0)', () => {
  it('auto is live once a live manifest was read, general before and for a stream that is not live', async () => {
    const { resolveNetworkGoal } = await import('../src');
    expect(resolveNetworkGoal('auto', true)).toBe('live');
    expect(resolveNetworkGoal('auto', false)).toBe('general');
    expect(resolveNetworkGoal('auto', null)).toBe('general');
    expect(resolveNetworkGoal('vod', true)).toBe('vod');
  });

  it('judges a live stream by the live first-byte limit', async () => {
    const { NetworkModel, evaluateNetwork, resolveNetworkGoal } = await import('../src');
    const { syntheticCases } = await import('./captures/synthetic');
    const c = syntheticCases()['panel-slow-first-byte-with-425'];
    if (!c || c.source !== 'panel') throw new Error('missing case');
    const m = new NetworkModel();
    m.push(c.requests);
    const { summary, requests } = m.snapshot();
    const level = (live: boolean | null) => evaluateNetwork({ ...summary, streamLive: live }, resolveNetworkGoal('auto', live), requests).assessment.levels.ttfbP95;
    expect(level(null)).toBe('warn');
    expect(level(true)).toBe('bad');
  });
});

describe('the event log marks the lines of a retry that worked (1.2.0 polish)', () => {
  it('marks the error report and the abandoned line of a recovered attempt, and only those', async () => {
    const { recoveredLogIds } = await import('../src');
    for (const [later, expected] of [[{ sn: 6, start: 24 }, true], [{ sn: 6, start: 25 }, false]] as const) {
      const agg = new Aggregator();
      agg.push([
        { type: 'session', t: 0, url: 'https://cdn.example/v/index.m3u8', protocol: 'hls', engine: 'hls.js' },
        { type: 'segmentAbandoned', t: 1000, kind: 'main', level: 2, bytes: 0, tRequest: 800, tEnd: 1000, reason: 'failed', start: 24, duration: 4, sn: 6, url: URL_, status: 503 },
        { type: 'error', t: 1000, fatal: false, category: 'networkError', code: 'fragLoadError', url: URL_, status: 503 },
        { type: 'segment', t: 1900, kind: 'main', level: 2, duration: 4, bytes: 1000, tRequest: 1300, tFirstByte: 1380, tEnd: 1900, bwEstimate: 1e7, start: later.start, sn: later.sn },
        { type: 'error', t: 9000, fatal: false, category: 'networkError', code: 'levelLoadError', url: 'https://cdn.example/v/other.m3u8' },
      ] as RawEvent[]);
      const snap = agg.snapshot() as unknown as { log: import('../src').LogEntry[]; timeline: import('../src').TimelineEntry[] };
      const log = snap.log;
      const entries = (agg as unknown as { timeline: { entries: { toArray(): import('../src').TimelineEntry[] } } }).timeline.entries.toArray();
      const ids = recoveredLogIds(log, entries);
      const marked = log.filter((l) => ids.has(l.id)).map((l) => l.kind).sort();
      expect(marked).toEqual(expected ? ['abandoned', 'error'] : []);
      // The log itself, as exported, is unchanged.
      expect(log.filter((l) => l.kind === 'error')).toHaveLength(2);
    }
  });
});
