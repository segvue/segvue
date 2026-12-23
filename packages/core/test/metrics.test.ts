import { describe, expect, it } from 'vitest';
import { Aggregator, NetworkModel, isoDuration, parseMpd, segmentMatchers, type NetRequest, type RawEvent } from '../src';

const session: RawEvent = { type: 'session', t: 0, url: 'https://a/x.m3u8', protocol: 'hls', engine: '' };
const ladder: RawEvent = {
  type: 'ladder',
  t: 0,
  renditions: [
    { index: 0, kind: 'main', bitrate: 4_000_000, averageBitrate: 3_000_000 },
    { index: 1, kind: 'main', bitrate: 1_000_000 },
  ],
};
const seg = (tEnd: number, ms: number, over: Partial<Extract<RawEvent, { type: 'segment' }>> = {}): RawEvent => ({
  type: 'segment',
  t: tEnd,
  kind: 'main',
  level: 0,
  duration: 2,
  bytes: 750_000, // 3 Mb/s over 2 s
  tRequest: tEnd - ms,
  tFirstByte: tEnd - ms + 50,
  tEnd,
  ...over,
});
const sample = (t: number, over: Partial<Extract<RawEvent, { type: 'sample' }>> = {}): RawEvent => ({
  type: 'sample',
  t,
  position: t / 1000,
  bufferAhead: 20,
  playing: true,
  levelBitrate: 3_000_000,
  bwEstimate: 6_000_000,
  ...over,
});

describe('player metrics', () => {
  it('counts overlapping downloads once for throughput', () => {
    const agg = new Aggregator();
    // Two 1 s downloads of 750 kB that overlap completely: 12 Mb in 1 s.
    agg.push([session, seg(1000, 1000), seg(1000, 1000, { kind: 'audio' })]);
    expect(agg.summary().avgThroughputBps).toBeCloseTo(12_000_000);
  });

  it('times startup from the play request, not from the session start', () => {
    const agg = new Aggregator();
    agg.push([session]);
    expect(agg.summary().startupState).toBe('waiting');
    agg.push([{ type: 'playRequest', t: 5000 }]);
    expect(agg.summary().startupState).toBe('loading');
    agg.push([{ type: 'startup', t: 5600 }]);
    expect(agg.summary()).toMatchObject({ startupMs: 600, startupState: 'started' });
  });

  it('reports a fatal error before the first frame as a failed start', () => {
    const agg = new Aggregator();
    agg.push([session, { type: 'playRequest', t: 0 }, { type: 'error', t: 900, fatal: true, category: 'networkError', code: 'manifestLoadError' }]);
    expect(agg.summary().startupState).toBe('failed');
  });

  it('includes a stall in progress in the stall time', () => {
    const agg = new Aggregator();
    agg.push([session, { type: 'stallStart', t: 1000, position: 1 }, sample(4000)]);
    expect(agg.summary()).toMatchObject({ currentStallMs: 3000, totalStallMs: 3000 });
  });

  it('keeps stall reports out of the error count', () => {
    const agg = new Aggregator();
    agg.push([session, { type: 'error', t: 1, fatal: false, category: 'mediaError', code: 'bufferStalledError' }, { type: 'error', t: 2, fatal: false, category: 'networkError', code: 'fragLoadError' }]);
    expect(agg.summary().errorCount).toBe(1);
    expect(agg.snapshot().log[0]).toMatchObject({ kind: 'error', stallRelated: true });
  });

  it('tells manual switches and downswitches apart', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      ladder,
      { type: 'levelSwitch', t: 1, kind: 'main', to: 0 },
      { type: 'levelSwitch', t: 2, kind: 'main', to: 1 },
      { type: 'levelSwitch', t: 3, kind: 'main', to: 0, manual: true },
    ]);
    expect(agg.summary()).toMatchObject({ switchCount: 1, downswitchCount: 1, manualSwitchCount: 1 });
    expect(agg.snapshot().log.at(-2)).toMatchObject({ kind: 'switch', direction: 'down', manual: false });
  });

  it('counts abandoned downloads separately', () => {
    const agg = new Aggregator();
    agg.push([session, { type: 'segmentAbandoned', t: 900, kind: 'main', level: 0, bytes: 1000, tRequest: 100, tEnd: 900, reason: 'aborted' }]);
    expect(agg.summary()).toMatchObject({ abandonedCount: 1, abandonedBytes: 1000, abandonedMs: 800, segmentCount: 0 });
  });

  it('gives the share of slow segments and logs one only when the buffer is low', () => {
    const agg = new Aggregator();
    agg.push([session, sample(0), seg(3000, 3000), seg(4000, 500)]);
    const s = agg.summary();
    expect(s.slowShare).toBeCloseTo(0.5);
    expect(s.slowCount).toBe(1);
    expect(agg.snapshot().log.filter((e) => e.kind === 'lowHeadroom')).toHaveLength(0);
    agg.push([sample(5000, { bufferAhead: 2 }), seg(8000, 3000)]);
    expect(agg.snapshot().log.filter((e) => e.kind === 'lowHeadroom')).toHaveLength(1);
  });

  it('compares actual segment bitrate with the declared average and peak', () => {
    const agg = new Aggregator();
    agg.push([session, ladder, seg(1000, 500)]);
    const s = agg.summary();
    expect(s.bitrateRatio).toBeCloseTo(1); // 3 Mb/s against AVERAGE-BANDWIDTH 3 Mb/s
    expect(s.peakBitrateRatio).toBeCloseTo(0.75); // against BANDWIDTH 4 Mb/s
  });

  it('weights played time per rendition and works out the played bitrate', () => {
    const agg = new Aggregator();
    agg.push([session, ladder, { type: 'levelSwitch', t: 0, kind: 'main', to: 0 }, sample(0), sample(1000), sample(2000, { levelBitrate: 1_000_000 })]);
    agg.push([{ type: 'levelSwitch', t: 2000, kind: 'main', to: 1 }, sample(3000)]);
    const s = agg.summary();
    expect(s.renditionTime).toEqual([
      { kind: 'main', index: 0, ms: 2000 },
      { kind: 'main', index: 1, ms: 1000 },
    ]);
    expect(s.avgPlayedBitrate).toBeCloseTo((3e6 * 2 + 1e6) / 3);
  });

  it('follows dropped frames, live latency and the buffer trend', () => {
    const agg = new Aggregator();
    const events: RawEvent[] = [session];
    for (let i = 0; i <= 10; i += 1) {
      events.push(sample(i * 1000, { droppedFrames: i * 2, totalFrames: i * 25, liveLatency: 3 + i * 0.1, targetLatency: 3, live: true, bufferAhead: 9 - i * 0.5 }));
    }
    agg.push(events);
    const s = agg.summary();
    expect(s.recentDropRate).toBeCloseTo(0.08);
    expect(s.live).toBe(true);
    expect(s.latencyTrend).toBeCloseTo(6); // 0.1 s per second
    expect(s.bufferTrend).toBeCloseTo(-0.5);
    expect(agg.snapshot().log.filter((e) => e.kind === 'bufferFalling')).toHaveLength(1);
  });

  it('logs a live playlist that reloads late', () => {
    const agg = new Aggregator();
    agg.push([
      session,
      { type: 'playlist', t: 0, key: 'main:0', live: true, targetDuration: 2 },
      { type: 'playlist', t: 2000, key: 'main:0', live: true, targetDuration: 2 },
      { type: 'playlist', t: 6000, key: 'main:0', live: true, targetDuration: 2 },
    ]);
    expect(agg.summary()).toMatchObject({ playlistLateCount: 1, maxPlaylistGapMs: 4000 });
  });

  it('counts seeks and their wait', () => {
    const agg = new Aggregator();
    agg.push([session, { type: 'seek', t: 1000, durationMs: 400 }, { type: 'seek', t: 5000, durationMs: 600 }]);
    expect(agg.summary()).toMatchObject({ seekCount: 2, totalSeekMs: 1000 });
  });
});

const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({
  url,
  status: 200,
  mimeType: '',
  startedAt: 1_000_000,
  time: 100,
  timings: { blocked: 30, send: 1, wait: 40, receive: 29 },
  bytes: 1000,
  ...over,
});

describe('DevTools metrics', () => {
  it('leaves the browser queue out of TTFB and download time', () => {
    const net = new NetworkModel();
    net.push([req('https://a/1.ts')]);
    const row = net.snapshot().requests[0];
    expect(row).toMatchObject({ queuedMs: 30, ttfbMs: 41, downloadMs: 70 });
    expect(net.summary().medianQueuedMs).toBe(30);
  });

  it('keeps cached responses out of the timing figures', () => {
    const net = new NetworkModel();
    net.push([req('https://a/1.ts', { fromCache: true, time: 1 }), req('https://a/2.ts')]);
    const s = net.summary();
    expect(s.cachedCount).toBe(1);
    expect(s.medianTtfbMs).toBe(41);
    expect(net.snapshot().requests[0]?.cached).toBe(true);
  });

  it('matches byte-range segments to their own durations', () => {
    const net = new NetworkModel();
    const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXTINF:4.0,', '#EXT-X-BYTERANGE:1000@0', 'all.mp4', '#EXTINF:2.0,', '#EXT-X-BYTERANGE:500', 'all.mp4', '#EXT-X-ENDLIST'].join('\n');
    net.push([req('https://a/media.m3u8', { content: playlist })]);
    net.push([req('https://a/all.mp4', { range: { start: 0, end: 999 } }), req('https://a/all.mp4', { range: { start: 1000, end: 1499 } })]);
    expect(net.snapshot().requests.map((r) => r.duration)).toEqual([4, 2]);
  });

  it('finds DASH segment durations from a captured manifest', () => {
    const mpd = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <SegmentTemplate media="v/$RepresentationID$/seg-$Number%05d$.m4s" initialization="v/$RepresentationID$/init.mp4" timescale="1000" duration="4000" startNumber="1"/>
      <Representation id="720p" bandwidth="3000000" width="1280" height="720" codecs="avc1.64001f"/>
    </AdaptationSet>
  </Period>
</MPD>`;
    const net = new NetworkModel();
    net.push([req('https://cdn/a/stream.mpd', { content: mpd }), req('https://cdn/a/v/720p/seg-00003.m4s', { time: 2030, timings: { blocked: 30, wait: 100 } })]);
    const row = net.snapshot().requests[0];
    expect(row?.duration).toBe(4);
    expect(row?.headroom).toBeCloseTo(2);
    expect(net.summary().slowShare).toBe(0);
  });
});

describe('MPD reader', () => {
  it('reads timelines and ISO durations', () => {
    expect(isoDuration('PT1M30.5S')).toBe(90.5);
    const mpd = parseMpd(
      `<MPD type="dynamic" minimumUpdatePeriod="PT2S"><UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-iso:2014" value="https://time"/><Period><AdaptationSet mimeType="audio/mp4"><SegmentTemplate media="a-$Time$.m4s" timescale="48000"><SegmentTimeline><S t="0" d="96000" r="2"/><S d="48000"/></SegmentTimeline></SegmentTemplate><Representation id="a" bandwidth="128000"/></AdaptationSet></Period></MPD>`,
      'https://cdn/live/x.mpd',
    );
    expect(mpd).toMatchObject({ type: 'dynamic', minimumUpdatePeriod: 2, hasUtcTiming: true });
    const [m] = segmentMatchers(mpd!);
    expect(m?.durationOf('https://cdn/live/a-288000.m4s')).toBe(1);
    expect(m?.durationOf('https://cdn/live/a-96000.m4s?tok=1')).toBe(2);
  });
});
