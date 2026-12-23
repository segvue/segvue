import { describe, expect, it } from 'vitest';
import { inspectDash, inspectHls, parseAttributes, parseHlsPlaylist, type Fetcher } from '../src';

const MASTER = `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-STREAM-INF:BANDWIDTH=800000,AVERAGE-BANDWIDTH=700000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",FRAME-RATE=29.970
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
mid/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6000000,AVERAGE-BANDWIDTH=6500000,CODECS="avc1.640028,mp4a.40.2"
https://other.example/high/index.m3u8
`;

const media = (durations: number[], target = 6, endList = true) =>
  [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${target}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    ...durations.flatMap((d, i) => [`#EXTINF:${d},`, `seg${i}.ts`]),
    ...(endList ? ['#EXT-X-ENDLIST'] : []),
  ].join('\n');

function fakeFetcher(files: Record<string, string | number>): Fetcher {
  return async (url) => {
    const v = files[url];
    if (v === undefined) return { ok: false, status: 404, text: '' };
    if (typeof v === 'number') return { ok: false, status: v, text: '' };
    return { ok: true, status: 200, text: v };
  };
}

describe('parseAttributes', () => {
  it('handles quoted values with commas', () => {
    expect(parseAttributes('BANDWIDTH=1,CODECS="a,b",RESOLUTION=1x2')).toEqual({
      BANDWIDTH: '1',
      CODECS: 'a,b',
      RESOLUTION: '1x2',
    });
  });
});

describe('parseHlsPlaylist', () => {
  it('parses a master playlist', () => {
    const p = parseHlsPlaylist(MASTER);
    expect(p.type).toBe('master');
    if (p.type !== 'master') return;
    expect(p.variants).toHaveLength(3);
    expect(p.variants[0]).toMatchObject({ uri: 'low/index.m3u8', bandwidth: 800000, width: 640, height: 360, frameRate: 29.97 });
    expect(p.independentSegments).toBe(true);
  });

  it('parses a media playlist', () => {
    const p = parseHlsPlaylist(media([6, 6, 4.5]));
    expect(p).toMatchObject({ type: 'media', targetDuration: 6, endList: true });
    if (p.type === 'media') expect(p.segments.map((s) => s.duration)).toEqual([6, 6, 4.5]);
  });

  it('rejects non-playlists', () => {
    expect(() => parseHlsPlaylist('<html>')).toThrow();
  });
});

describe('inspectHls', () => {
  it('finds problems in variants and across variants', async () => {
    const base = 'https://cdn.example/vod/master.m3u8';
    const result = await inspectHls(
      base,
      fakeFetcher({
        [base]: MASTER,
        'https://cdn.example/vod/low/index.m3u8': media([6, 6, 6, 6]),
        // one segment of 7.2 s rounds to 7 > target 6
        'https://cdn.example/vod/mid/index.m3u8': media([6, 7.2, 6]),
        'https://other.example/high/index.m3u8': 403,
      }),
      () => 0,
    );
    const codes = result.findings.map((f) => f.code);
    expect(codes).toContain('hlsAverageAboveBandwidth');
    expect(codes).toContain('hlsMissingResolution');
    expect(codes).toContain('hlsSegmentOverTarget');
    expect(codes).toContain('hlsSegmentCountMismatch');
    expect(codes).toContain('hlsDurationMismatch');
    expect(result.findings.find((f) => f.code === 'fetchFailed')).toMatchObject({ variant: 2, values: { status: 403 } });
    expect(result.findings.find((f) => f.code === 'hlsSegmentOverTarget')).toMatchObject({
      variant: 1,
      values: { count: 1, target: 6, max: 7.2 },
    });
    expect(codes).not.toContain('hlsNoIndependentSegments');
    expect(result.variants.map((v) => v.status)).toEqual(['ok', 'ok', 'failed']);
    expect(result.variants[0]).toMatchObject({ segmentCount: 4, totalDuration: 24, live: false });
    expect(result.raw.map((r) => r.label)).toEqual(['master', 0, 1]);
  });

  it('does not compare segment counts of live variants', async () => {
    const base = 'https://cdn.example/live/master.m3u8';
    const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="mp4a.40.2"\na.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2,CODECS="mp4a.40.2"\nb.m3u8\n';
    const result = await inspectHls(
      base,
      fakeFetcher({
        [base]: master,
        'https://cdn.example/live/a.m3u8': media([6, 6], 6, false),
        'https://cdn.example/live/b.m3u8': media([6, 6, 6], 6, false),
      }),
    );
    expect(result.findings.map((f) => f.code)).toEqual(['hlsNoIndependentSegments']);
  });

  it('reports a playlist that cannot be loaded or parsed', async () => {
    const url = 'https://x.example/a.m3u8';
    expect((await inspectHls(url, fakeFetcher({ [url]: 500 }))).findings).toEqual([
      { code: 'fetchFailed', severity: 'error', values: { status: 500 } },
    ]);
    expect((await inspectHls(url, fakeFetcher({ [url]: '<html></html>' }))).findings[0]?.code).toBe('hlsNotPlaylist');
  });

  it('checks a bare media playlist', async () => {
    const url = 'https://x.example/media.m3u8';
    const result = await inspectHls(url, fakeFetcher({ [url]: media([10, 4], 6) }));
    expect(result.variants).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ code: 'hlsSegmentOverTarget', variant: 0 });
  });
});

describe('inspectDash', () => {
  it('keeps the raw MPD and reports an empty one', async () => {
    const url = 'https://x.example/a.mpd';
    const result = await inspectDash(url, fakeFetcher({ [url]: '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"></MPD>' }));
    expect(result.findings[0]?.code).toBe('dashNoRepresentations');
    expect(result.raw[0]?.label).toBe('master');
  });

  it('checks representations and live settings', async () => {
    const url = 'https://x.example/live.mpd';
    const mpd = `<MPD type="dynamic" suggestedPresentationDelay="PT6S"><Period><AdaptationSet contentType="video">
      <SegmentTemplate media="$RepresentationID$-$Number$.m4s" timescale="90000" duration="180000"/>
      <Representation id="hd" bandwidth="3000000" width="1280" height="720" codecs="avc1.64001f"/>
      <Representation id="sd" bandwidth="3000000"/>
    </AdaptationSet></Period></MPD>`;
    const result = await inspectDash(url, fakeFetcher({ [url]: mpd }));
    const codes = result.findings.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['dashMissingCodecs', 'dashMissingResolution', 'dashDuplicateBandwidth', 'dashLiveNoAvailabilityStart', 'dashLiveNoUtcTiming', 'dashLiveDelay']));
    expect(result.variants).toHaveLength(2);
    expect(result.variants[0]).toMatchObject({ uri: 'hd', targetDuration: 2, live: true, height: 720 });
  });
});

describe('HLS alternate renditions and I-frame playlists', () => {
  it('checks EXT-X-MEDIA playlists, missing groups and I-frame playlists', async () => {
    const base = 'https://x.example/';
    const master = [
      '#EXTM3U',
      '#EXT-X-INDEPENDENT-SEGMENTS',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",URI="audio.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aac",SUBTITLES="subs"',
      'v.m3u8',
      '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=100000,URI="iframe.m3u8"',
    ].join('\n');
    const media = (n: number, extra = '') => ['#EXTM3U', '#EXT-X-TARGETDURATION:4', extra, ...Array.from({ length: n }, () => '#EXTINF:4.0,\ns.ts'), '#EXT-X-ENDLIST'].filter(Boolean).join('\n');
    const result = await inspectHls(
      `${base}master.m3u8`,
      fakeFetcher({ [`${base}master.m3u8`]: master, [`${base}v.m3u8`]: media(5), [`${base}audio.m3u8`]: media(3), [`${base}iframe.m3u8`]: media(5) }),
    );
    const codes = result.findings.map((f) => `${f.code}${f.rendition ? `@${f.rendition}` : ''}`);
    expect(codes).toEqual(expect.arrayContaining(['hlsMissingMediaGroup', 'hlsRenditionDurationMismatch@AUDIO English en', 'hlsIframeNotIframesOnly@I-FRAME 1']));
    expect(result.renditions.map((r) => r.label)).toEqual(['AUDIO English en', 'I-FRAME 1']);
  });
});
