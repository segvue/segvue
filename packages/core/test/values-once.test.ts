import { describe, expect, it } from 'vitest';
import {
  Aggregator,
  assessNetwork,
  assessPlayback,
  MpdParseCache,
  NetworkModel,
  networkVerdictOf,
  onlyTinyStalls,
  problemCount,
  recoveredBy,
  resolveGoal,
  timelineProblems,
  type NetRequest,
  type RawEvent,
  type TimelineEntry,
} from '../src/index';

const MPD = (from: number) =>
  `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S"><Period id="p" start="PT0S"><AdaptationSet id="1" contentType="video" mimeType="video/mp4"><SegmentTemplate timescale="1000" media="v-$Number$.m4s" startNumber="${from}"><SegmentTimeline><S t="${from * 2000}" d="2000" r="4"/></SegmentTimeline></SegmentTemplate><Representation id="v1" bandwidth="1000000"/></AdaptationSet></Period></MPD>`;

describe('MPD parse reuse', () => {
  it('reuses the parse of the same text from the same address, and only then', () => {
    const cache = new MpdParseCache();
    const a = cache.parse(MPD(50), 'https://cdn.example/live.mpd');
    expect(cache.parse(MPD(50), 'https://cdn.example/live.mpd')).toBe(a);
    expect(cache.hits).toBe(1);
    // A new address resolves relative paths elsewhere; new text is a new manifest.
    expect(cache.parse(MPD(50), 'https://edge2.example/live.mpd')).not.toBe(a);
    expect(cache.parse(MPD(51), 'https://cdn.example/live.mpd')).not.toBe(a);
    expect(cache.hits).toBe(1);
  });

  it('keeps a bounded number of addresses and parses every time when turned off', () => {
    const cache = new MpdParseCache(true, 2);
    for (const host of ['a', 'b', 'c']) cache.parse(MPD(50), `https://${host}.example/live.mpd`);
    expect(cache.size).toBe(2);
    const off = new MpdParseCache(false);
    const first = off.parse(MPD(50), 'https://cdn.example/live.mpd');
    expect(off.parse(MPD(50), 'https://cdn.example/live.mpd')).not.toBe(first);
    expect(off.hits).toBe(0);
  });

  it('still observes every receipt: a repeated MPD stalls the live window with or without reuse', () => {
    const events = (reuse: boolean) => {
      const agg = new Aggregator({ reuseMpdParse: reuse });
      agg.push([
        { type: 'session', t: 0, url: 'https://cdn.example/live.mpd', protocol: 'dash', engine: 'dash.js' },
        ...[0, 2000, 4000, 6000, 8000, 10_000].map((t): RawEvent => ({ type: 'mpd', t, url: 'https://cdn.example/live.mpd', text: MPD(50) })),
      ]);
      return agg.summary();
    };
    const on = events(true);
    expect(on).toEqual(events(false));
    expect(on.playlistStallCount).toBeGreaterThan(0);
  });

  it('starts a reset session with an empty cache', () => {
    const model = new NetworkModel();
    const mpd = (t: number): NetRequest => ({ url: 'https://cdn.example/live.mpd', status: 200, mimeType: 'application/dash+xml', startedAt: t, time: 50, timings: { wait: 20 }, bytes: 800, content: MPD(50) });
    model.push([mpd(1000), mpd(3000)]);
    model.reset();
    model.push([mpd(5000)]);
    expect(model.snapshot().summary.requestCount).toBe(1);
  });
});

describe('the panel past its 2,000 kept rows', () => {
  it('judges failures from the whole session, not the rows still kept', () => {
    const seg = (i: number, status: number): NetRequest => ({ url: `https://cdn.example/v/seg${i}.ts`, status, mimeType: 'video/mp2t', startedAt: 1_000_000 + i * 100, time: 60, timings: { wait: 20, receive: 40 }, bytes: 50_000 });
    const requests = [...Array.from({ length: 300 }, (_, i) => seg(i, 403)), ...Array.from({ length: 2000 }, (_, i) => seg(300 + i, 200))];
    const model = new NetworkModel({ maxRequests: 2000 });
    model.push(requests);
    const { summary, requests: rows } = model.snapshot();
    expect(rows.length).toBe(2000);
    expect(rows.some((r) => r.status === 403)).toBe(false);
    expect(summary.failedCount).toBe(300);
    const assessment = assessNetwork(summary, resolveGoal('auto', null));
    const verdict = networkVerdictOf(summary, assessment, rows);
    const failed = verdict.findings.find((f) => f.id === 'failedRequests');
    expect(failed?.headline.values?.[0]).toEqual({ count: 300 });
  });
});

describe('tiny stalls: the notes and the timeline count the same', () => {
  const session = (lengths: number[]) => {
    const agg = new Aggregator();
    const events: RawEvent[] = [
      { type: 'session', t: 0, url: 'https://cdn.example/v/index.m3u8', protocol: 'hls', engine: 'hls.js' },
      { type: 'playRequest', t: 100 },
      { type: 'startup', t: 600 },
    ];
    lengths.forEach((ms, i) => events.push({ type: 'stallStart', t: 5000 + i * 5000, position: 4 + i * 5 }, { type: 'stallEnd', t: 5000 + i * 5000 + ms, position: 4 + i * 5 }));
    agg.push(events);
    const s = agg.summary();
    const assessment = assessPlayback(s, resolveGoal('auto', s.live));
    const stalls = lengths.map((ms, i) => ({ t: 5000 + i * 5000, position: 4 + i * 5, durationMs: ms }));
    const problems = timelineProblems([], stalls, { tinyStalls: onlyTinyStalls(s) });
    return { stallNote: assessment.notes.some((n) => n.key === 'stalls' || n.key === 'stallTime'), count: problemCount(problems), listed: problems.length };
  };

  it('249 ms in two stalls is tiny: no note, nothing counted, both still listed', () => {
    expect(session([124, 125])).toEqual({ stallNote: false, count: 0, listed: 2 });
  });

  it('250 ms in two stalls is not: the note and the count both say so', () => {
    expect(session([125, 125])).toEqual({ stallNote: true, count: 2, listed: 2 });
  });
});

describe('a retry is tied to its attempt only by the player’s own evidence', () => {
  const entry = (over: Partial<TimelineEntry>): TimelineEntry => ({
    t: 0, kind: 'main', level: 2, start: 24, duration: 4, sn: 6, url: null, bytes: 0, ttfbMs: null, downloadMs: 100, status: 'ok', httpStatus: null, gapBefore: null, part: false, headroom: null, ...over,
  });

  it('ties the same segment number at the same position', () => {
    const failed = entry({ status: 'failed', httpStatus: 503 });
    const ok = entry({ t: 500 });
    expect(recoveredBy(failed, [failed, ok])).toBe(ok);
  });

  it('does not tie an overlapping segment with another number, or an earlier one', () => {
    const failed = entry({ t: 1000, status: 'failed' });
    expect(recoveredBy(failed, [failed, entry({ t: 1500, sn: 7, start: 25 })])).toBeNull();
    expect(recoveredBy(failed, [failed, entry({ t: 500 })])).toBeNull();
  });
});

describe('a failed hls.js segment is one failure', () => {
  const run = (retried: boolean) => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'https://cdn.example/v/index.m3u8', protocol: 'hls', engine: 'hls.js' },
      { type: 'segmentAbandoned', t: 1000, kind: 'main', level: 2, bytes: 0, tRequest: 800, tEnd: 1000, reason: 'failed', start: 24, duration: 4, sn: 6, url: 'https://cdn.example/v/seg6.ts', status: 503 },
      { type: 'error', t: 1000, fatal: false, category: 'networkError', code: 'fragLoadError', url: 'https://cdn.example/v/seg6.ts', status: 503 },
      ...(retried ? [{ type: 'segment', t: 1900, kind: 'main', level: 2, duration: 4, bytes: 1000, tRequest: 1300, tFirstByte: 1380, tEnd: 1900, bwEstimate: 1e7, start: 24, sn: 6 } as RawEvent] : []),
    ]);
    return agg.summary();
  };

  it('is no error once a retry brings the segment', () => {
    expect(run(true).errorCount).toBe(0);
  });

  it('stays an error from the first while no retry brings it', () => {
    const s = run(false);
    expect(s.errorCount).toBe(1);
    expect(assessPlayback(s, resolveGoal('auto', s.live)).notes.some((n) => n.key === 'errors')).toBe(true);
  });

  it('counts an error report on its own when nothing ties it to a segment', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'https://cdn.example/v/index.m3u8', protocol: 'hls', engine: 'hls.js' },
      { type: 'segmentAbandoned', t: 1000, kind: 'main', level: 2, bytes: 0, tRequest: 800, tEnd: 1000, reason: 'failed', url: 'https://cdn.example/v/seg6.ts' },
      { type: 'error', t: 1000, fatal: false, category: 'networkError', code: 'fragLoadError', url: 'https://cdn.example/v/seg6.ts' },
    ]);
    expect(agg.summary().errorCount).toBe(1);
  });
});
