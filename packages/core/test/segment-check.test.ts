import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseHlsPlaylist, type HlsMediaPlaylist } from '../src/hls-playlist';
import { checkSegments, type ByteFetcher, type SegmentSource } from '../src/segment-check';

const dir = fileURLToPath(new URL('./fixtures/segments/', import.meta.url));
const BASE = 'https://cdn.example/v/';

/** Serves the fixture named by the URL's last path part; anything else is a 404. */
const fetchBytes: ByteFetcher = async (url) => {
  const name = url.slice(url.lastIndexOf('/') + 1);
  try {
    return { ok: true, status: 200, bytes: new Uint8Array(readFileSync(dir + name)) };
  } catch {
    return { ok: false, status: 404, bytes: new Uint8Array() };
  }
};

function media(lines: string[]): HlsMediaPlaylist {
  const p = parseHlsPlaylist(['#EXTM3U', '#EXT-X-TARGETDURATION:4', ...lines, '#EXT-X-ENDLIST'].join('\n'));
  if (p.type !== 'media') throw new Error('not media');
  return p;
}

const source = (variant: number, codecs: string | null, lines: string[]): SegmentSource => ({ variant, url: `${BASE}${variant}.m3u8`, codecs, playlist: media(lines) });
const fmp4 = ['#EXT-X-MAP:URI="init.mp4"', '#EXTINF:2.0,', 'out0.m4s', '#EXTINF:2.0,', 'out1.m4s'];

describe('segment checks', () => {
  it('finds nothing wrong in well-formed fMP4 segments', async () => {
    const { reports, findings } = await checkSegments([source(0, 'avc1.64000d,mp4a.40.2', fmp4)], fetchBytes);
    expect(findings).toEqual([]);
    expect(reports.map((r) => [r.sequence, r.start, r.duration, r.keyframeStart])).toEqual([
      [0, 0, 2, true],
      [1, 2, 2, true],
    ]);
  });

  it('flags a segment far from its EXTINF and a codec the playlist does not list', async () => {
    const lines = ['#EXT-X-MAP:URI="init.mp4"', '#EXTINF:4.0,', 'out0.m4s'];
    const { findings } = await checkSegments([source(0, 'hvc1.1.6.L93.B0,mp4a.40.2', lines)], fetchBytes);
    expect(findings.map((f) => [f.code, f.values])).toEqual([
      ['segCodecMismatch', { found: 'avc', listed: 'hvc1.1.6.L93.B0,mp4a.40.2' }],
      ['segDurationMismatch', { sequence: 0, actual: 2, listed: 4 }],
    ]);
  });

  it('flags timestamps that jump between segments, unless a discontinuity says so', async () => {
    const jump = ['#EXT-X-MAP:URI="init.mp4"', '#EXTINF:2.0,', 'out1.m4s', '#EXTINF:2.0,', 'out0.m4s'];
    const { findings } = await checkSegments([source(0, null, jump)], fetchBytes);
    expect(findings.map((f) => [f.code, f.values])).toEqual([['segTimestampGap', { sequence: 1, gap: -4 }]]);

    const marked = ['#EXT-X-MAP:URI="init.mp4"', '#EXTINF:2.0,', 'out1.m4s', '#EXT-X-DISCONTINUITY', '#EXTINF:2.0,', 'out0.m4s'];
    expect((await checkSegments([source(0, null, marked)], fetchBytes)).findings).toEqual([]);
  });

  it('flags a variant whose segments do not open on a keyframe, and variants that start apart', async () => {
    const { findings } = await checkSegments(
      [source(0, 'avc1.42c01e,mp4a.40.2', ['#EXTINF:2.0,', 'seg_1.m2t']), source(1, 'avc1.42c01e,mp4a.40.2', ['#EXTINF:2.0,', 'nokey.m2t']), source(2, null, fmp4.slice(0, 3))],
      fetchBytes,
    );
    expect(findings.map((f) => f.code)).toEqual(['segNoKeyframe']);
    expect(findings[0]?.variant).toBe(1);

    const apart = await checkSegments([source(0, null, ['#EXTINF:2.0,', 'seg_1.m2t']), source(1, null, ['#EXTINF:2.0,', 'hevc.m2t'])], fetchBytes);
    expect(apart.findings.map((f) => [f.code, f.values])).toEqual([['segMisaligned', { sequence: 0, spread: 1.941 }]]);
  });

  it('reports downloads that fail and skips encrypted playlists', async () => {
    const missing = await checkSegments([source(0, null, ['#EXTINF:2.0,', 'gone.ts'])], fetchBytes);
    expect(missing.findings.map((f) => [f.code, f.values])).toEqual([['segFetchFailed', { sequence: 0, status: 404 }]]);

    const locked = await checkSegments([source(0, null, ['#EXT-X-KEY:METHOD=AES-128,URI="k"', '#EXTINF:2.0,', 'seg_1.m2t'])], fetchBytes);
    expect(locked.findings.map((f) => f.code)).toEqual(['segEncrypted']);
    expect(locked.reports).toEqual([]);
  });
});

describe('media playlist segments', () => {
  it('keeps URIs, byte ranges (continuing offsets) and the init section', () => {
    const p = media([
      '#EXT-X-MAP:URI="main.mp4",BYTERANGE="700@0"',
      '#EXT-X-BYTERANGE:1000@700',
      '#EXTINF:2.0,',
      'main.mp4',
      '#EXT-X-BYTERANGE:1200',
      '#EXTINF:2.0,',
      'main.mp4',
    ]);
    expect(p.segments.map((s) => [s.uri, s.byteRange])).toEqual([
      ['main.mp4', { length: 1000, offset: 700 }],
      ['main.mp4', { length: 1200, offset: 1700 }],
    ]);
    expect(p.segments[0]?.map).toEqual({ uri: 'main.mp4', byteRange: { length: 700, offset: 0 } });
  });
});
