import { describe, expect, it } from 'vitest';
import { Aggregator, NetworkModel, dashLiveWindows, parseMpd, type NetRequest, type RawEvent } from '../src';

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
