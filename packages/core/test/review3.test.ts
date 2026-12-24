import { describe, expect, it } from 'vitest';
import { parseMpd } from '../src/dash-mpd';
import { dashSegmentSources } from '../src/dash-segments';
import { buildExport, stripQueries } from '../src/export';
import { inspectHls } from '../src/inspect';

const snapshot = { session: { url: 'https://a.example/master.m3u8', protocol: 'hls' }, summary: {}, ladder: [], log: [], segments: [], samples: [] } as never;
const meta = { app: 'SegVue', appVersion: '1', engine: 'hls.js', startedAt: 0, exportedAt: 0 };

describe('a whole inspection in the default export', () => {
  it('keeps no token from relative addresses anywhere in it', async () => {
    const master = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",URI="a.m3u8?token=TEST"\n#EXT-X-STREAM-INF:BANDWIDTH=123000,AUDIO="a"\nv.m3u8?token=TEST\n#EXT-X-STREAM-INF:BANDWIDTH=456000\nmissing.m3u8?token=TEST';
    const media = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\ns.ts?token=TEST\n#EXT-X-ENDLIST';
    const inspection = await inspectHls('https://a.example/master.m3u8', async (u) =>
      u.includes('master') ? { ok: true, status: 200, text: master } : u.includes('missing') ? { ok: false, status: 404, text: '' } : { ok: true, status: 200, text: media },
    );
    expect(JSON.stringify(inspection)).toContain('TEST');
    expect(buildExport('json', snapshot, meta, inspection).text).not.toContain('TEST');
    expect(buildExport('json', snapshot, { ...meta, fullUrls: true }, inspection).text).toContain('v.m3u8?token=TEST');
  });

  it('takes a fragment off MPD addresses and leaves other attributes alone', () => {
    const out = stripQueries('<?xml version="1.0"?>\n<MPD><BaseURL>m/#TEST</BaseURL><SegmentTemplate media="s$Number$.m4s#TEST" initialization=\'i.mp4#TEST\'/><Role schemeIdUri="urn:x#role" value="main"/></MPD>');
    expect(out).not.toContain('TEST');
    expect(out).toContain('schemeIdUri="urn:x#role"');
  });
});

describe('live DASH across periods', () => {
  it('asks an ended period only for the segments it holds', async () => {
    const now = Date.UTC(2026, 0, 1);
    const start = new Date(now - 20_000).toISOString();
    const tpl = '<SegmentTemplate timescale="1" duration="2" startNumber="1" media="p$Number$.m4s" initialization="i.mp4"/>';
    const mpd = parseMpd(
      `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${start}"><Period id="1" start="PT0S"><AdaptationSet mimeType="video/mp4">${tpl}<Representation id="v1" bandwidth="1000" codecs="avc1.4d401f"/></AdaptationSet></Period><Period id="2" start="PT4S"><AdaptationSet mimeType="video/mp4">${tpl}<Representation id="v2" bandwidth="1000" codecs="avc1.4d401f"/></AdaptationSet></Period></MPD>`,
      'https://a.example/m.mpd',
    )!;
    const { sources } = await dashSegmentSources(mpd, mpd.representations, now, async () => ({ ok: false, status: 404, bytes: new Uint8Array() }));
    expect(sources[0]!.playlist.segments.map((s) => s.uri.split('/').pop())).toEqual(['p1.m4s', 'p2.m4s']);
    // The open period: 16 s in, segments 1-8 have ended; the newest four are listed.
    expect(sources[1]!.playlist.segments.map((s) => s.uri.split('/').pop())).toEqual(['p5.m4s', 'p6.m4s', 'p7.m4s', 'p8.m4s']);
  });
});
