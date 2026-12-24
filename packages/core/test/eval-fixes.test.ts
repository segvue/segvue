import { describe, expect, it } from 'vitest';
import { checkKeys } from '../src/aes-key';
import { Aggregator } from '../src/aggregator';
import { parseMpd } from '../src/dash-mpd';
import { parseSidx } from '../src/dash-segments';
import { buildExport, stripQueries } from '../src/export';
import { parseHlsPlaylist, type HlsMediaPlaylist } from '../src/hls-playlist';
import { hideInlineKeys, inspectDash, inspectHls, type Fetcher } from '../src/inspect';
import { checkSegments, sampledSequences, type ByteFetcher } from '../src/segment-check';
import { carryQuery, tokenExpiry } from '../src/token';

const mpd = (timeline: string, extra = '') =>
  `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" ${extra}><Period><AdaptationSet mimeType="video/mp4"><SegmentTemplate timescale="1" media="s$Number$.m4s" initialization="i.mp4"><SegmentTimeline>${timeline}</SegmentTimeline></SegmentTemplate><Representation id="v" bandwidth="1000" codecs="avc1.4d401f" width="320" height="180"/></AdaptationSet></Period></MPD>`;

describe('signed addresses', () => {
  it('reads past a path token with broken percent escapes, in the check and the summary', () => {
    const url = 'https://a.example/exp=1~hmac=ab%ZZ/x.m3u8';
    expect(() => tokenExpiry(url)).not.toThrow();
    const agg = new Aggregator();
    agg.push([{ type: 'session', t: 0, url, protocol: 'hls', engine: 'hls.js' } as never]);
    expect(() => agg.summary()).not.toThrow();
  });

  it('carries a token only to the same origin, never from https to http', () => {
    const from = 'https://cdn.example/master.m3u8?token=t';
    expect(carryQuery('https://cdn.example/k.key', from)).toBe('https://cdn.example/k.key?token=t');
    expect(carryQuery('http://cdn.example/k.key', from)).toBe('http://cdn.example/k.key');
    expect(carryQuery('https://cdn.example:8443/k.key', from)).toBe('https://cdn.example:8443/k.key');
    expect(carryQuery('https://other.example/k.key', from)).toBe('https://other.example/k.key');
  });

  it('compares a token expiry with the VOD length in seconds', async () => {
    const now = Date.UTC(2026, 0, 1);
    const exp = Math.floor((now + 35_000) / 1000);
    const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:11', ...Array.from({ length: 5 }, (_, i) => `#EXTINF:11,\ns${i}.ts`), '#EXT-X-ENDLIST'].join('\n');
    const result = await inspectHls(`https://a.example/v.m3u8?exp=${exp}`, async () => ({ ok: true, status: 200, text: playlist }), () => now);
    expect(result.findings.map((f) => f.code)).toContain('tokenExpiresBeforeEnd');
  });
});

describe('redirects', () => {
  it('resolves relative addresses against where the playlist came from', async () => {
    const asked: string[] = [];
    const fetcher: Fetcher = async (url) => {
      asked.push(url);
      if (url === 'https://a.example/start/master.m3u8') return { ok: true, status: 200, url: 'https://edge.example/live/master.m3u8', text: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nv/0.m3u8' };
      return { ok: true, status: 200, text: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\ns.ts\n#EXT-X-ENDLIST' };
    };
    await inspectHls('https://a.example/start/master.m3u8', fetcher);
    expect(asked).toContain('https://edge.example/live/v/0.m3u8');
  });
});

describe('DASH timelines', () => {
  it('repeats a negative @r up to the next S', () => {
    const m = parseMpd(mpd('<S t="0" d="2" r="-1"/><S t="10" d="2"/>'), 'https://a.example/m.mpd')!;
    expect(m.representations[0]!.timeline.map((e) => e.t)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it('repeats a negative @r on the last S up to the period end', () => {
    const m = parseMpd(mpd('<S t="0" d="2" r="-1"/>', 'mediaPresentationDuration="PT10S"'), 'https://a.example/m.mpd')!;
    expect(m.representations[0]!.timelineCount).toBe(5);
  });

  it('checks a timeline of 400,000 segments without overflowing', async () => {
    const text = mpd(Array.from({ length: 40 }, () => '<S d="2" r="9999"/>').join(''), 'mediaPresentationDuration="PT800000S"');
    const result = await inspectDash('https://a.example/m.mpd', async () => ({ ok: true, status: 200, text }));
    expect(result.variants[0]).toMatchObject({ segmentCount: 400_000, maxSegmentDuration: 2 });
  });

  it('asks only for segments that a short VOD has', async () => {
    const text = `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT2S"><Period><AdaptationSet mimeType="video/mp4"><SegmentTemplate timescale="1" duration="2" media="s$Number$.m4s" initialization="i.mp4"/><Representation id="v" bandwidth="1000" codecs="avc1.4d401f" width="320" height="180"/></AdaptationSet></Period></MPD>`;
    const asked: string[] = [];
    const fetchBytes: ByteFetcher = async (url) => {
      asked.push(url);
      return { ok: false, status: 404, bytes: new Uint8Array() };
    };
    await inspectDash('https://a.example/m.mpd', async () => ({ ok: true, status: 200, text }), Date.now, fetchBytes);
    expect(asked.filter((u) => /s\d+\.m4s$/.test(u))).toEqual(['https://a.example/s1.m4s']);
  });

  it('gives up on a sidx box too short for its header', () => {
    const box = new Uint8Array([0, 0, 0, 8, 0x73, 0x69, 0x64, 0x78]);
    expect(parseSidx(box, 0)).toBeNull();
  });
});

describe('AES-128 samples', () => {
  const live = (): HlsMediaPlaylist => {
    const lines = ['#EXTM3U', '#EXT-X-TARGETDURATION:2', '#EXT-X-MEDIA-SEQUENCE:0'];
    for (let i = 0; i < 8; i++) lines.push(`#EXT-X-KEY:METHOD=AES-128,URI="k.key?v=${i}"`, '#EXTINF:2,', `s${i}.ts`);
    const p = parseHlsPlaylist(lines.join('\n'));
    if (p.type !== 'media') throw new Error('not media');
    return p;
  };

  it('downloads the keys of the segments it will sample first', async () => {
    const p = live();
    const asked: string[] = [];
    const fetchBytes: ByteFetcher = async (url) => {
      asked.push(url);
      return { ok: true, status: 200, bytes: new Uint8Array(16) };
    };
    const src = { variant: 0, url: 'https://a.example/v.m3u8', playlist: p };
    const sampled = sampledSequences([p]);
    expect(sampled).toEqual([[5, 6]]);
    await checkKeys([src], fetchBytes, sampled);
    expect(asked.slice(0, 2)).toEqual(['https://a.example/k.key?v=5', 'https://a.example/k.key?v=6']);
  });

  it('says a sample was not checked when its key was not downloaded', async () => {
    const p = live();
    const keys = new Map([['https://a.example/k.key?v=0', new Uint8Array(16)]]);
    const { findings, reports } = await checkSegments([{ variant: 0, url: 'https://a.example/v.m3u8', codecs: null, playlist: p }], async () => ({ ok: true, status: 200, bytes: new Uint8Array(32) }), keys);
    expect(findings.map((f) => f.code)).toContain('segKeyNotFetched');
    expect(findings.map((f) => f.code)).not.toContain('segUnreadable');
    expect(reports).toEqual([]);
  });
});

describe('what is shown and exported', () => {
  it('hides an inline key', () => {
    expect(hideInlineKeys('#EXT-X-KEY:METHOD=AES-128,URI="data:text/plain;base64,AAECAwQFBgcICQoLDA0ODw==",IV=0x1')).toBe('#EXT-X-KEY:METHOD=AES-128,URI="data:(hidden)",IV=0x1');
  });

  it('takes tokens off addresses in exported files unless asked to keep them', () => {
    expect(stripQueries('https://a.example/v.m3u8?token=t#x')).toBe('https://a.example/v.m3u8');
    expect(stripQueries('#EXTINF:2,\ns0.ts?token=t\n#EXT-X-MAP:URI="init.mp4?token=t"')).toBe('#EXTINF:2,\ns0.ts\n#EXT-X-MAP:URI="init.mp4"');
    const snapshot = { session: { url: 'https://a.example/v.m3u8?token=secret', protocol: 'hls' }, summary: {}, ladder: [], log: [], segments: [], samples: [] } as never;
    const meta = { app: 'SegVue', appVersion: '1', engine: 'hls.js', startedAt: 0, exportedAt: 0 };
    expect(buildExport('json', snapshot, meta, null).text).not.toContain('secret');
    expect(buildExport('json', snapshot, { ...meta, fullUrls: true }, null).text).toContain('secret');
  });
});
