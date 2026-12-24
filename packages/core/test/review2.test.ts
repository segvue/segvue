import { describe, expect, it } from 'vitest';
import { parseMpd } from '../src/dash-mpd';
import { dashSegmentSources } from '../src/dash-segments';
import { buildExport, stripQueries } from '../src/export';
import { hideInlineKeys } from '../src/inspect';
import { NetworkModel, type NetRequest } from '../src/network';
import { playlistKey } from '../src/token';

describe('taking tokens out of exports', () => {
  const mpd = `<?xml version="1.0" encoding="UTF-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">\n  <BaseURL>media/?token=TEST</BaseURL>\n  <SegmentTemplate media='s-$Number$.m4s?token=TEST' initialization="i.mp4?token=TEST"/>\n</MPD>`;

  it('handles both quotes and element text in an MPD and keeps the XML declaration', () => {
    const out = stripQueries(mpd);
    expect(out).not.toContain('TEST');
    expect(out.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(out).toContain("media='s-$Number$.m4s'");
    expect(out).toContain('<BaseURL>media/</BaseURL>');
  });

  it('takes tokens out of a playlist in the exported inspection, and keeps it a valid playlist', () => {
    const hls = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4?token=TEST"\n#EXTINF:2,\n  s0.ts?token=TEST\n#EXT-X-ENDLIST\n';
    const snapshot = { session: { url: 'https://a.example/v.m3u8?token=TEST', protocol: 'hls' }, summary: {}, ladder: [], log: [], segments: [], samples: [] } as never;
    const inspection = { raw: [{ label: 'master', url: 'https://a.example/v.m3u8?token=TEST', text: hls, truncated: false }, { label: 0, url: 'https://a.example/m.mpd', text: mpd, truncated: false }] } as never;
    const text = buildExport('json', snapshot, { app: 'SegVue', appVersion: '1', engine: 'x', startedAt: 0, exportedAt: 0 }, inspection).text;
    expect(text).not.toContain('TEST');
    const raw = JSON.parse(text).inspection.raw;
    expect(raw[0].text).toBe('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\n  s0.ts\n#EXT-X-ENDLIST\n');
    expect(raw[1].text.startsWith('<?xml')).toBe(true);
  });

  it('hides an inline key on an indented key tag', () => {
    expect(hideInlineKeys('  #EXT-X-KEY:METHOD=AES-128,URI="data:;base64,AAAA"')).toBe('  #EXT-X-KEY:METHOD=AES-128,URI="data:(hidden)"');
    expect(hideInlineKeys('\t#EXT-X-SESSION-KEY:METHOD=AES-128,URI="data:;base64,AAAA"')).toContain('data:(hidden)');
  });
});

describe('telling DevTools live playlists apart', () => {
  it('keeps the query that picks a playlist and drops tokens and delivery directives', () => {
    expect(playlistKey('https://c.example/p.m3u8?track=video&token=1')).toBe(playlistKey('https://c.example/p.m3u8?token=2&track=video'));
    expect(playlistKey('https://c.example/p.m3u8?track=video')).not.toBe(playlistKey('https://c.example/p.m3u8?track=audio'));
    expect(playlistKey('https://c.example/p.m3u8?_HLS_msn=10&_HLS_part=2')).toBe('https://c.example/p.m3u8');
  });

  it('follows a video and an audio playlist on one path separately', () => {
    const model = new NetworkModel();
    const pl = (seq: number) => ['#EXTM3U', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${seq}`, ...[0, 1, 2].map((i) => `#EXTINF:2,\ns${seq + i}.ts`)].join('\n');
    const req = (ms: number, track: string, seq: number): NetRequest => ({ url: `https://c.example/p.m3u8?track=${track}`, status: 200, mimeType: 'application/vnd.apple.mpegurl', startedAt: 1_000_000 + ms, time: 10, timings: {}, bytes: 100, content: pl(seq) });
    model.push([req(0, 'video', 100), req(100, 'audio', 0), req(2000, 'video', 101), req(2100, 'audio', 1)]);
    expect(model.summary()).toMatchObject({ playlistResetCount: 0, playlistSkippedSegments: 0 });
  });
});

describe('live DASH with fixed-length segments', () => {
  it('asks only for segments that have already ended', async () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const start = new Date(now - 2500).toISOString();
    const mpd = parseMpd(`<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${start}"><Period start="PT0S"><AdaptationSet mimeType="video/mp4"><SegmentTemplate timescale="1" duration="2" startNumber="1" media="s$Number$.m4s" initialization="i.mp4"/><Representation id="v" bandwidth="1000" codecs="avc1.4d401f"/></AdaptationSet></Period></MPD>`, 'https://a.example/m.mpd')!;
    const { sources } = await dashSegmentSources(mpd, mpd.representations, now, async () => ({ ok: false, status: 404, bytes: new Uint8Array() }));
    expect(sources[0]!.playlist.segments.map((s) => s.uri)).toEqual(['https://a.example/s1.m4s']);
  });
});
