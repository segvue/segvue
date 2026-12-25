import { describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator';
import { CmcdStats, formatCmcd, parseCmcd } from '../src/cmcd';
import { parseMpd } from '../src/dash-mpd';
import { assessNetwork } from '../src/diagnosis';
import { parseHlsPlaylist, type HlsMediaPlaylist } from '../src/hls-playlist';
import { checkLowLatency, checkMpd } from '../src/inspect';
import { NetworkModel } from '../src/network';

function media(lines: string[]): HlsMediaPlaylist {
  const p = parseHlsPlaylist(['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-VERSION:9', ...lines].join('\n'));
  if (p.type !== 'media') throw new Error('not media');
  return p;
}

const LL = [
  '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=1.0,CAN-SKIP-UNTIL=24',
  '#EXT-X-PART-INF:PART-TARGET=0.33334',
  '#EXT-X-MEDIA-SEQUENCE:100',
  '#EXTINF:4.0,',
  's100.m4s',
  '#EXT-X-PART:DURATION=0.33334,URI="s101.0.m4s",INDEPENDENT=YES',
  '#EXT-X-PART:DURATION=0.33334,URI="s101.1.m4s"',
  '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="s101.2.m4s"',
  '#EXT-X-RENDITION-REPORT:URI="../720/p.m3u8",LAST-MSN=101,LAST-PART=1',
];
const codes = (f: { code: string }[]) => f.map((x) => x.code);

describe('Low-Latency HLS checks', () => {
  it('reads the LL tags and finds a well-formed playlist clean', () => {
    const p = media(LL);
    expect(p.lowLatency).toMatchObject({ partTarget: 0.33334, preloadHint: true, renditionReports: 1 });
    expect(p.lowLatency.serverControl).toEqual({ canBlockReload: true, partHoldBack: 1, holdBack: null, canSkipUntil: 24 });
    expect(p.lowLatency.parts).toHaveLength(2);
    // Parts aren't segments.
    expect(p.segments).toHaveLength(1);
    expect(codes(checkLowLatency(p, 0, true))).toEqual([]);
  });

  it('flags what RFC 8216bis requires and recommends', () => {
    const p = media([
      '#EXT-X-SERVER-CONTROL:PART-HOLD-BACK=0.5,HOLD-BACK=6',
      '#EXT-X-PART-INF:PART-TARGET=0.33334',
      '#EXTINF:4.0,',
      's0.m4s',
      '#EXT-X-PART:DURATION=0.5,URI="p0.m4s"',
      '#EXT-X-PART:DURATION=0.3,URI="p1.m4s"',
    ]);
    expect(codes(checkLowLatency(p, 0, true))).toEqual([
      'hlsHoldBackLow',
      'llPartOverTarget',
      'llNoBlockingReload',
      'llPartHoldBackLow',
      'llNoPreloadHint',
      'llNoIndependentParts',
      'llNoRenditionReport',
    ]);
    expect(codes(checkLowLatency(media([...LL.slice(1), '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=0.8']), 0))).toEqual(['llPartHoldBackTight']);
  });

  it('says nothing about a regular playlist', () => {
    expect(codes(checkLowLatency(media(['#EXTINF:4.0,', 's0.ts']), 0, true))).toEqual([]);
  });

  it('reads low-latency DASH and asks for a target', () => {
    const mpd = (service: string) =>
      parseMpd(
        `<MPD type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S">${service}<UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-iso:2014" value="https://time"/>
          <Period><AdaptationSet contentType="video"><Representation id="v" bandwidth="1" codecs="avc1.64001f" width="1" height="1">
            <SegmentTemplate timescale="1000" duration="2000" availabilityTimeOffset="1.5" media="s_$Number$.m4s"/>
          </Representation></AdaptationSet></Period></MPD>`,
        'https://x/l.mpd',
      )!;
    const withTarget = mpd('<ServiceDescription><Latency target="3000" min="2000" max="6000"/></ServiceDescription>');
    expect(withTarget.lowLatency).toEqual({ targetLatency: 3, availabilityTimeOffset: 1.5, chunked: true });
    expect(codes(checkMpd(withTarget)).filter((c) => c.startsWith('dashL'))).toEqual(['dashLowLatency']);
    expect(codes(checkMpd(mpd(''))).filter((c) => c.startsWith('dashL'))).toEqual(['dashLowLatency', 'dashLlNoTarget']);
  });

  it('counts parts apart and keeps them out of the download figures', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'x', protocol: 'hls', engine: '' },
      { type: 'playlist', t: 1, key: 'level:0', live: true, targetDuration: 4, partTarget: 0.333, lowLatencyMode: true },
      { type: 'segment', t: 900, kind: 'main', level: 0, duration: 0.333, bytes: 40_000, tRequest: 0, tFirstByte: 10, tEnd: 900, part: true },
      { type: 'segment', t: 1500, kind: 'main', level: 0, duration: 4, bytes: 500_000, tRequest: 1000, tFirstByte: 1050, tEnd: 1500 },
    ]);
    const s = agg.summary();
    expect([s.segmentCount, s.partCount, s.partTarget, s.lowLatencyMode]).toEqual([1, 1, 0.333, true]);
    // Only the whole segment is timed: 4 s of media in 0.5 s.
    expect(s.minHeadroom).toBe(8);
  });
});

describe('CMCD', () => {
  it('reads a query payload', () => {
    const r = parseCmcd('https://cdn/x/s1.m4s?CMCD=' + encodeURIComponent('bl=21300,br=3200,bs,cid="faec5fc2",d=4004,mtp=25400,ot=v,sf=h,sid="6e2fb550",st=v,tb=6000'));
    expect(r).toMatchObject({ mode: 'query', problems: [] });
    expect(r?.data).toMatchObject({ bl: 21300, bs: true, sid: '6e2fb550', ot: 'v' });
    expect(formatCmcd(r!.data)).toBe('bl=21300,br=3200,bs,cid="faec5fc2",d=4004,mtp=25400,ot=v,sf=h,sid="6e2fb550",st=v,tb=6000');
  });

  it('reads the four headers and checks each key is in its own', () => {
    const r = parseCmcd('https://cdn/x/s1.m4s', { 'CMCD-Object': 'br=3200,d=4004,ot=v', 'cmcd-request': 'bl=21300,mtp=25400', 'CMCD-Session': 'sid="a",sf=h,st=v', 'CMCD-Status': 'bs,bl=5' });
    expect(r?.mode).toBe('header');
    expect(r?.problems).toEqual([
      { code: 'duplicate', key: 'bl' },
      { code: 'wrongHeader', key: 'bl', detail: 'CMCD-Request' },
    ]);
  });

  it('finds keys, types and tokens that break CTA-5004', () => {
    const r = parseCmcd('https://cdn/x/s1.m4s?CMCD=' + encodeURIComponent('br=3.5,foo=1,com.example-x=1,ot=video,sid=abc,su=true'));
    expect(r?.problems.map((p) => `${p.code}:${p.key}`)).toEqual(['badValue:br', 'unknownKey:foo', 'badToken:ot', 'badValue:sid', 'badValue:su']);
  });

  it('sums a page and notes starvation and bad payloads', () => {
    const net = new NetworkModel();
    const req = (n: number, cmcd: string) => ({
      url: `https://cdn/x/s${n}.ts?CMCD=${encodeURIComponent(cmcd)}`,
      status: 200,
      mimeType: 'video/mp2t',
      startedAt: 1000 * n,
      time: 200,
      timings: { wait: 50, receive: 150 },
      bytes: 100_000,
    });
    net.push([req(1, 'bl=5000,sid="a"'), req(2, 'bs,bl=0,sid="a"'), req(3, 'bl=1000,ot=x,sid="a"'), { ...req(4, ''), url: 'https://cdn/x/s4.ts' }]);
    const c = net.summary().cmcd!;
    expect([c.withCmcd, c.requests, c.mode, c.sessions, c.starvation, c.invalid, c.keys]).toEqual([3, 4, 'query', 1, 1, 1, ['bl', 'bs', 'ot', 'sid']]);
    expect(net.snapshot().requests[1]?.cmcd).toEqual({ text: 'bl=0,bs,sid="a"', problems: 0, mode: 'query' });
    const notes = assessNetwork(net.summary()).notes.map((n) => n.message);
    expect(notes).toContain('noteCmcdStarvation');
    expect(notes).toContain('noteCmcdInvalid');
    expect(new CmcdStats().figures()).toBeNull();
  });
});
