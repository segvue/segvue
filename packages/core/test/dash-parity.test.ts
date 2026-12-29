import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Aggregator, DashTimeNumbering, LiveTracker, NetworkModel, dashLiveWindows, parseMpd, type NetRequest, type RawEvent } from '../src';

const session = { type: 'session', t: 0, url: 'https://cdn.example/live.mpd', protocol: 'dash', engine: 'dash.js' } as RawEvent;

/** A live MPD whose video timeline lists `count` 2 s segments from segment `from` (in $Time$ or $Number$ form). */
function liveMpd(from: number, count: number, opts: { number?: boolean; mup?: string; periodStart?: string } = {}): string {
  const media = opts.number ? 'v-$Number$.m4s' : 'v-$Time$.m4s';
  return `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="${opts.mup ?? 'PT2S'}">
  <Period id="p" start="${opts.periodStart ?? 'PT0S'}">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
      <SegmentTemplate timescale="1000" media="${media}" startNumber="${opts.number ? from : 1}">
        <SegmentTimeline><S t="${from * 2000}" d="2000" r="${count - 1}"/></SegmentTimeline>
      </SegmentTemplate>
      <Representation id="v1" bandwidth="1000000" codecs="avc1.4d401f"/>
      <Representation id="v2" bandwidth="2000000" codecs="avc1.4d401f"/>
    </AdaptationSet>
    <AdaptationSet id="2" contentType="audio" mimeType="audio/mp4">
      <SegmentTemplate timescale="1000" media="a-$Time$.m4s">
        <SegmentTimeline><S t="${from * 2000}" d="2000" r="${count - 1}"/></SegmentTimeline>
      </SegmentTemplate>
      <Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
</MPD>`;
}

describe('live DASH windows', () => {
  it('counts a $Time$ timeline in segment lengths and a $Number$ one by number, once per adaptation set', () => {
    const byTime = dashLiveWindows(parseMpd(liveMpd(50, 5), 'https://cdn.example/live.mpd')!);
    expect(byTime).toEqual([
      { key: 'dash:0:video:1', first: 50, last: 54, segmentDuration: 2 },
      { key: 'dash:0:audio:2', first: 50, last: 54, segmentDuration: 2 },
    ]);
    const byNumber = dashLiveWindows(parseMpd(liveMpd(300, 4, { number: true }), 'https://cdn.example/live.mpd')!);
    expect(byNumber[0]).toMatchObject({ first: 300, last: 303 });
  });

  it('follows only the newest period, keyed by its start, and nothing in a static MPD', () => {
    const two = liveMpd(10, 3).replace('</MPD>', '').replace(/<\/Period>\s*$/, '</Period>') + liveMpd(0, 2, { periodStart: 'PT60S' }).replace(/^[\s\S]*?<Period/, '<Period');
    const windows = dashLiveWindows(parseMpd(two, 'https://cdn.example/live.mpd')!);
    expect(windows.map((w) => w.key)).toEqual(['dash:60:video:1', 'dash:60:audio:2']);
    expect(dashLiveWindows(parseMpd(liveMpd(0, 3).replace('type="dynamic"', 'type="static"'), 'https://x/a.mpd')!)).toEqual([]);
  });
});

describe('live DASH changes in the player', () => {
  const mpd = (t: number, text: string): RawEvent => ({ type: 'mpd', t, url: 'https://cdn.example/live.mpd', text });

  it('logs an MPD that refreshes with no new segment, once per adaptation set, and a late refresh', () => {
    const agg = new Aggregator();
    agg.push([session, mpd(0, liveMpd(50, 5)), mpd(2000, liveMpd(51, 5)), mpd(4000, liveMpd(51, 5)), mpd(6000, liveMpd(51, 5)), mpd(12_000, liveMpd(57, 5))]);
    const s = agg.summary();
    expect(s.playlistStallCount).toBe(2);
    expect(s.playlistLateCount).toBe(1);
    const kinds = agg.snapshot().log.map((l) => l.kind);
    expect(kinds.filter((k) => k === 'playlistStalled')).toHaveLength(2);
    expect(kinds).toContain('playlistLate');
  });

  it('counts segments that left the window before a refresh saw them', () => {
    const agg = new Aggregator();
    agg.push([session, mpd(0, liveMpd(50, 5, { number: true })), mpd(2000, liveMpd(58, 5, { number: true }))]);
    expect(agg.summary().playlistSkippedSegments).toBe(2 * 3);
  });

  it('has no playlist steps in the waterfall, and the first audio segment when there is an audio set', () => {
    const agg = new Aggregator();
    agg.push([session, { type: 'manifest', t: 40, tRequest: 10 }, mpd(40, liveMpd(0, 3).replace('type="dynamic"', 'type="static"'))]);
    const steps = agg.view(null).waterfall ?? [];
    const ids = steps.map((s) => s.id);
    expect(ids).not.toContain('playlist');
    expect(ids).not.toContain('audioPlaylist');
    expect(ids).toContain('firstAudio');
    expect(steps.find((s) => s.id === 'manifest')).toMatchObject({ start: 10, end: 40 });
  });
});

describe('live DASH changes in the DevTools panel', () => {
  it('reads the page\'s live MPDs', () => {
    const model = new NetworkModel();
    const at = (ms: number, from: number): NetRequest => ({
      url: 'https://cdn.example/live.mpd',
      status: 200,
      mimeType: 'application/dash+xml',
      startedAt: 1_000_000 + ms,
      time: 50,
      timings: { wait: 40, receive: 10 },
      bytes: 2000,
      content: liveMpd(from, 5),
    });
    model.push([at(0, 10), at(2000, 10), at(4000, 10), at(6000, 10)]);
    expect(model.summary().playlistStallCount).toBe(2);
  });
});

describe('low-latency DASH segments read while being made', () => {
  it('counts them but leaves them out of throughput and headroom in the player', () => {
    const agg = new Aggregator();
    const seg = (t: number, chunked: boolean): RawEvent => ({ type: 'segment', t, kind: 'video', level: 0, duration: 2, bytes: 250_000, tRequest: t - 1900, tFirstByte: t - 1880, tEnd: t, ...(chunked ? { chunked: true } : {}) });
    agg.push([session, seg(2000, true), seg(4000, true), seg(6000, true)]);
    const s = agg.summary();
    expect(s).toMatchObject({ segmentCount: 3, chunkedCount: 3, minHeadroom: null, lowLatencyMode: true });
    agg.push([seg(8000, false)]);
    expect(agg.summary().minHeadroom).toBeGreaterThan(1);
  });

  it('leaves them out in the DevTools panel when the MPD offers segments early', () => {
    const model = new NetworkModel();
    const ll = liveMpd(10, 5, { number: true }).replace('<SegmentTemplate timescale="1000" media="v-', '<SegmentTemplate availabilityTimeOffset="1.5" timescale="1000" media="v-');
    const req = (url: string, mimeType: string, content?: string): NetRequest => ({ url, status: 200, mimeType, startedAt: 1_000_000, time: 1900, timings: { wait: 20, receive: 1880 }, bytes: 250_000, ...(content ? { content } : {}) });
    model.push([req('https://cdn.example/live.mpd', 'application/dash+xml', ll), req('https://cdn.example/v-12.m4s', 'video/mp4')]);
    const row = model.snapshot().requests[0]!;
    expect(row.duration).toBe(2);
    expect(row.headroom).toBeNull();
    expect(row.throughputBps).toBeNull();
  });
});

describe('DASH segment check: hierarchical sidx and $SubNumber$', () => {
  const readFile = async (name: string) => new Uint8Array((await import('node:fs')).readFileSync(fileURLToPath(new URL(`./fixtures/dash/${name}`, import.meta.url))));

  /** A version-0 sidx with one reference to another sidx, `length` bytes long and `firstOffset` bytes after this box. */
  const topSidx = (firstOffset: number, length: number): Uint8Array => {
    const b = new Uint8Array(44);
    const v = new DataView(b.buffer);
    v.setUint32(0, 44);
    b.set([0x73, 0x69, 0x64, 0x78], 4); // 'sidx'
    v.setUint32(12, 1); // reference_ID
    v.setUint32(16, 1000); // timescale
    v.setUint32(20, 0); // earliest_presentation_time
    v.setUint32(24, firstOffset);
    v.setUint16(30, 1); // reference_count
    v.setUint32(32, 0x80000000 | length); // reference_type 1: another sidx
    v.setUint32(36, 6000); // subsegment_duration
    v.setUint32(40, 0x90000000); // starts with SAP
    return b;
  };

  it('follows a hierarchical index down to the media references', async () => {
    const { inspectDash } = await import('../src/inspect');
    const single = await readFile('single.mp4');
    const mpd = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT6S"><Period><AdaptationSet contentType="video">
  <Representation id="v" mimeType="video/mp4" codecs="avc1.42c00b" bandwidth="60000" width="160" height="90"><BaseURL>single.mp4</BaseURL>
    <SegmentBase indexRange="600-643"><Initialization range="0-791"/></SegmentBase>
  </Representation></AdaptationSet></Period></MPD>`;
    const asked: string[] = [];
    // The top index sits at 600 and points at the file's own sidx at 792 (76 bytes).
    const top = topSidx(792 - 644, 76);
    const result = await inspectDash(
      'https://cdn.example/d/h.mpd',
      async () => ({ ok: true, status: 200, text: mpd }),
      () => 0,
      async (_url, range) => {
        asked.push(range ? `${range.offset}+${range.length}` : 'all');
        if (range?.offset === 600) return { ok: true, status: 206, bytes: top };
        return { ok: true, status: 206, bytes: range ? single.slice(range.offset, range.offset + range.length) : single };
      },
    );
    expect(result.findings.filter((f) => f.code.startsWith('segIndex'))).toEqual([]);
    expect(result.segments?.map((r) => [r.sequence, r.duration])).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(asked.slice(0, 2)).toEqual(['600+44', '792+76']);
  });

  it('fills $SubNumber$ and reads the first sub-segment of each segment', async () => {
    const { expandTemplate, dashSegmentSources } = await import('../src/dash-segments');
    expect(expandTemplate('s_$Number$_$SubNumber%02d$.m4s', { id: 'v', bandwidth: 1 }, 7, 0, 3)).toBe('s_7_03.m4s');
    const mpd = parseMpd(
      `<MPD type="static" mediaPresentationDuration="PT8S"><Period><AdaptationSet contentType="video">
        <Representation id="v" bandwidth="1" codecs="avc1.64001f" width="1" height="1">
          <SegmentTemplate timescale="1000" media="s_$Number$_$SubNumber$.m4s" startNumber="1">
            <SegmentTimeline><S t="0" d="4000" k="4" r="1"/></SegmentTimeline>
          </SegmentTemplate>
        </Representation></AdaptationSet></Period></MPD>`,
      'https://cdn.example/d/sub.mpd',
    )!;
    const { sources } = await dashSegmentSources(mpd, mpd.representations, 0, async () => ({ ok: false, status: 0, bytes: new Uint8Array() }));
    expect(sources[0]!.playlist.segments.map((s) => [s.uri, s.duration])).toEqual([
      ['https://cdn.example/d/s_1_1.m4s', 1],
      ['https://cdn.example/d/s_2_1.m4s', 1],
    ]);
  });
});

describe('DASH in the DevTools panel and the log', () => {
  it('gives SegmentList segments their length, by address and byte range', () => {
    const model = new NetworkModel();
    const mpd = `<MPD type="static" mediaPresentationDuration="PT6S"><Period><AdaptationSet contentType="video">
      <Representation id="v" bandwidth="1" codecs="avc1.64001f"><BaseURL>v.mp4</BaseURL>
        <SegmentList timescale="1000" duration="2000"><SegmentURL mediaRange="100-199"/><SegmentURL mediaRange="200-299"/></SegmentList>
      </Representation></AdaptationSet></Period></MPD>`;
    const base = { status: 200, startedAt: 1_000_000, time: 100, timings: { wait: 20, receive: 80 }, bytes: 100 };
    model.push([
      { ...base, url: 'https://cdn.example/l.mpd', mimeType: 'application/dash+xml', content: mpd },
      { ...base, url: 'https://cdn.example/v.mp4', mimeType: 'video/mp4', range: { start: 200, end: 299 } },
    ]);
    expect(model.snapshot().requests[0]!.duration).toBe(2);
  });

  it('logs a period change and flags a stall at it', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      { type: 'adBreak', t: 100, id: 'period:p2', start: 30, duration: null, source: 'period' },
      { type: 'adBreak', t: 100, id: 'period:p2', start: 30, duration: null, source: 'period' },
      { type: 'stallStart', t: 200, position: 30.2 } as RawEvent,
    ]);
    const log = agg.snapshot().log;
    expect(log.filter((l) => l.kind === 'periodChange')).toHaveLength(1);
    const s = agg.summary();
    expect(s.adBreakCount).toBe(0);
    expect(s.adBoundaryStallCount).toBe(1);
  });
});

describe('DASH manifest check', () => {
  it('reports a shared bandwidth only within one adaptation set', async () => {
    const { checkMpd } = await import('../src/inspect');
    const mpd = (sets: string) => parseMpd(`<MPD type="static" mediaPresentationDuration="PT6S"><Period>${sets}</Period></MPD>`, 'https://x/a.mpd')!;
    const audio = (id: string, lang: string, reps: string) => `<AdaptationSet id="${id}" contentType="audio" lang="${lang}">${reps}</AdaptationSet>`;
    const rep = (id: string) => `<Representation id="${id}" bandwidth="128000" codecs="mp4a.40.2"><SegmentTemplate timescale="1" duration="2" media="${id}-$Number$.m4s"/></Representation>`;
    const codes = (m: ReturnType<typeof mpd>) => checkMpd(m).map((f) => f.code);
    expect(codes(mpd(audio('1', 'en', rep('a')) + audio('2', 'ko', rep('b'))))).not.toContain('dashDuplicateBandwidth');
    expect(codes(mpd(audio('1', 'en', rep('a') + rep('b'))))).toContain('dashDuplicateBandwidth');
  });
});

describe('live DASH $Time$ numbering', () => {
  /** A live MPD with one video timeline, from [start, duration] pairs in seconds. */
  const timed = (segments: Array<[number, number]>) =>
    parseMpd(
      `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S">
  <Period id="p" start="PT0S">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
      <SegmentTemplate timescale="1" media="v-$Time$.m4s">
        <SegmentTimeline>${segments.map(([t, d]) => `<S t="${t}" d="${d}"/>`).join('')}</SegmentTimeline>
      </SegmentTemplate>
      <Representation id="v1" bandwidth="1000000" codecs="avc1.4d401f"/>
    </AdaptationSet>
  </Period>
</MPD>`,
      'https://cdn.example/live.mpd',
    )!;
  const follow = (...loads: Array<Array<[number, number]>>) => {
    const numbering = new DashTimeNumbering();
    const live = new LiveTracker();
    const changes = loads.flatMap((load, i) => dashLiveWindows(timed(load), numbering).flatMap((w) => live.observe(i * 2000, w.key, w.first, w.last, w.segmentDuration)));
    return { changes, figures: live.figures() };
  };

  it('keeps numbers moving forward when the typical segment length changes', () => {
    const { changes, figures } = follow([[1000, 2], [1002, 2], [1004, 3]], [[1002, 2], [1004, 3], [1007, 3]], [[1004, 3], [1007, 3], [1010, 3]]);
    expect(changes).toEqual([]);
    expect(figures.playlistResetCount).toBe(0);
  });

  it('still tells a restart and segments that left unseen', () => {
    expect(follow([[1000, 2], [1002, 2]], [[0, 2], [2, 2]]).figures.playlistResetCount).toBe(1);
    const skipped = follow([[1000, 2], [1002, 2]], [[1008, 2], [1010, 2]]);
    expect(skipped.changes).toMatchObject([{ kind: 'playlistSkipped', count: 2 }]);
  });
});

