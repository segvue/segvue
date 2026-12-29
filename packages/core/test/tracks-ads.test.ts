import { describe, expect, it } from 'vitest';
import {
  Aggregator,
  checkDashAds,
  checkDashTracks,
  checkHlsAds,
  checkHlsTracks,
  checkWebVtt,
  assessPlayback,
  hlsTracks,
  inspectHls,
  isLanguageTag,
  parseHlsPlaylist,
  parseMpd,
  parseScte35,
  type Fetcher,
  type HlsMasterPlaylist,
  type HlsMediaPlaylist,
} from '../src';

// A splice_insert from the SCTE-35 examples.
const SCTE_B64 = '/DAvAAAAAAAA///wFAVIAACPf+/+c2nALv4AUsz1AAAAAAAKAAhDVUVJAAABNWLbowo=';
const SCTE_HEX = `0x${[...atob(SCTE_B64)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

const codes = (findings: { code: string }[]) => findings.map((f) => f.code);
const master = (text: string) => parseHlsPlaylist(text) as HlsMasterPlaylist;
const media = (text: string) => parseHlsPlaylist(text) as HlsMediaPlaylist;

const GOOD_MASTER = `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="한국어",LANGUAGE="ko",AUTOSELECT=YES,CHANNELS="2",URI="ko.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="sub-en.m3u8"
#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",NAME="CC",LANGUAGE="en",INSTREAM-ID="CC1"
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aac",SUBTITLES="subs",CLOSED-CAPTIONS="cc"
low.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aac",SUBTITLES="subs",CLOSED-CAPTIONS="cc"
high.m3u8
`;

describe('tracks', () => {
  it('reads EXT-X-MEDIA tracks and finds nothing wrong with a tidy master', () => {
    const p = master(GOOD_MASTER);
    expect(p.media[0]).toMatchObject({ default: true, autoselect: true, channels: '2' });
    expect(p.variants[0]?.closedCaptions).toBe('cc');
    const tracks = hlsTracks(p);
    expect(tracks.map((t) => [t.type, t.language, t.format])).toEqual([
      ['audio', 'en', null],
      ['audio', 'ko', null],
      ['subtitles', 'en', 'WebVTT'],
      ['captions', 'en', 'CEA-608'],
    ]);
    expect(codes(checkHlsTracks(p))).toEqual(['trackFound']);
    expect(checkHlsTracks(p)[0]?.values).toEqual({ audio: 2, subtitles: 1, captions: 1, languages: 'en, ko' });
  });

  it('flags RFC 8216 mistakes in EXT-X-MEDIA', () => {
    const p = master(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Main",LANGUAGE="English",DEFAULT=YES,URI="a1.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Main",DEFAULT=YES,AUTOSELECT=YES,URI="a2.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Forced",LANGUAGE="en",FORCED=YES
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="b",NAME="Other",LANGUAGE="en",FORCED=YES,CHANNELS="2",URI="b.m3u8"
#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",NAME="CC",URI="cc.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="avc1.4d401e",AUDIO="a",CLOSED-CAPTIONS="missing"
v1.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.4d401f,mp4a.40.2"
v2.m3u8
`);
    const found = codes(checkHlsTracks(p));
    expect(found).toEqual(
      expect.arrayContaining([
        'trackBadLanguage',
        'trackNoLanguage',
        'trackDefaultNotAutoselect',
        'trackSubtitlesNoUri',
        'trackForcedNotSubtitles',
        'trackCaptionsUri',
        'trackCaptionsNoInstream',
        'trackNoChannels',
        'trackDuplicateName',
        'trackManyDefaults',
        'trackGroupsDiffer',
        'trackAudioGroupUneven',
        'trackNoAudioCodec',
        'hlsMissingMediaGroup',
      ]),
    );
  });

  it('tells language tags from names', () => {
    expect(isLanguageTag('en')).toBe(true);
    expect(isLanguageTag('pt-BR')).toBe(true);
    expect(isLanguageTag('zh-Hant-TW')).toBe(true);
    expect(isLanguageTag('English')).toBe(false);
    expect(isLanguageTag('ko_KR')).toBe(false);
  });

  it('checks the start of WebVTT segments', () => {
    expect(checkWebVtt('WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n\n00:00.000 --> 00:01.000\nHi', 'S')).toEqual([]);
    expect(codes(checkWebVtt('\uFEFFWEBVTT\n\n00:00.000 --> 00:01.000\nHi', 'S'))).toEqual(['vttNoTimestampMap']);
    expect(codes(checkWebVtt('1\n00:00:00,000 --> 00:00:01,000\nHi', 'S'))).toEqual(['vttNotWebvtt']);
  });

  it('loads the first subtitle segment during a manifest check', async () => {
    const base = 'https://example.com/';
    const files: Record<string, string> = {
      [`${base}master.m3u8`]: GOOD_MASTER,
      [`${base}low.m3u8`]: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n#EXT-X-ENDLIST',
      [`${base}high.m3u8`]: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nb.ts\n#EXT-X-ENDLIST',
      [`${base}en.m3u8`]: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nen.aac\n#EXT-X-ENDLIST',
      [`${base}ko.m3u8`]: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nko.aac\n#EXT-X-ENDLIST',
      [`${base}sub-en.m3u8`]: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nsub-en-0.vtt\n#EXT-X-ENDLIST',
      [`${base}sub-en-0.vtt`]: 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello',
    };
    const fetcher: Fetcher = async (url) => (files[url] === undefined ? { ok: false, status: 404, text: '' } : { ok: true, status: 200, text: files[url] as string });
    const result = await inspectHls(`${base}master.m3u8`, fetcher);
    expect(result.tracks?.length).toBe(4);
    const vtt = result.findings.find((f) => f.code === 'vttNoTimestampMap');
    expect(vtt?.rendition).toBe('SUBTITLES English en');
  });

  it('checks DASH audio and text adaptation sets', () => {
    const mpd = parseMpd(
      `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4"><Representation id="v" bandwidth="1000" width="640" height="360" codecs="avc1.4d401e"/></AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4" lang="en"><Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"/></AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4" lang="Korean"><AudioChannelConfiguration value="2"/><Representation id="a2" bandwidth="128000" codecs="mp4a.40.2"/></AdaptationSet>
    <AdaptationSet contentType="text" mimeType="application/x-subrip"><Representation id="t1" bandwidth="1000"/></AdaptationSet>
    <AdaptationSet contentType="text" mimeType="text/vtt" lang="en"><Role schemeIdUri="urn:mpeg:dash:role:2011" value="subtitle"/><Representation id="t2" bandwidth="1000"/></AdaptationSet>
  </Period>
</MPD>`,
      'https://example.com/a.mpd',
    );
    expect(mpd).not.toBeNull();
    const found = codes(checkDashTracks(mpd!));
    expect(found).toEqual(expect.arrayContaining(['trackFound', 'trackBadLanguage', 'trackNoLanguage', 'dashTextFormat', 'dashAudioNoMain']));
    expect(found.filter((c) => c === 'dashTextFormat')).toHaveLength(1);
  });
});

describe('ad markers', () => {
  it('reads SCTE-35 in hex and base64', () => {
    expect(parseScte35(SCTE_B64)).toEqual({ ok: true, command: 'splice_insert' });
    expect(parseScte35(SCTE_HEX)).toEqual({ ok: true, command: 'splice_insert' });
    expect(parseScte35('0xFC00').ok).toBe(false);
    expect(parseScte35('not base64!').ok).toBe(false);
  });

  it('reads DATERANGE and cue tags and finds nothing wrong when they are tidy', () => {
    const p = media(`#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-PROGRAM-DATE-TIME:2026-12-23T00:00:00Z
#EXTINF:6,
a.ts
#EXT-X-DATERANGE:ID="ad1",START-DATE="2026-12-23T00:00:06Z",PLANNED-DURATION=12,SCTE35-OUT=${SCTE_HEX}
#EXT-X-CUE-OUT:12
#EXT-X-DISCONTINUITY
#EXTINF:6,
ad1.ts
#EXT-X-CUE-OUT-CONT:ElapsedTime=6,Duration=12
#EXTINF:6,
ad2.ts
#EXT-X-CUE-IN
#EXT-X-DISCONTINUITY
#EXTINF:6,
b.ts
#EXT-X-ENDLIST`);
    expect(p.programDateTime).toBe(true);
    expect(p.ads.dateRanges[0]).toMatchObject({ id: 'ad1', plannedDuration: 12 });
    expect(p.ads.cues.map((c) => c.kind)).toEqual(['out', 'cont', 'in']);
    expect(p.ads.cues[0]?.duration).toBe(12);
    expect(checkHlsAds(p)).toEqual([]);
  });

  it('flags broken ad markers', () => {
    const p = media(`#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-DATERANGE:ID="x",START-DATE="2026-12-23T00:00:06Z",END-DATE="2026-12-23T00:00:00Z"
#EXT-X-DATERANGE:ID="y",START-DATE="2026-12-23T00:00:06Z"
#EXT-X-DATERANGE:ID="y",START-DATE="2026-12-23T00:01:06Z"
#EXT-OATCLS-SCTE35:bm90IHNjdGU=
#EXTINF:6,
a.ts
#EXT-X-DISCONTINUITY
#EXTINF:6,
b.ts
#EXT-X-CUE-OUT
#EXTINF:6,
c.ts
#EXT-X-ENDLIST`);
    expect(codes(checkHlsAds(p, { variant: 0 }))).toEqual(['hlsDaterangeNoPdt', 'hlsDaterangeBad', 'hlsDaterangeConflict', 'adScte35Bad', 'adCueNoDuration', 'adCueUnclosed', 'adCueNoDiscontinuity']);
  });

  it('reads SCTE-35 event streams in an MPD', () => {
    const mpd = parseMpd(
      `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:scte35="urn:scte:scte35:2014:xml+bin" type="static" mediaPresentationDuration="PT60S">
  <Period>
    <EventStream schemeIdUri="urn:scte:scte35:2014:xml+bin" timescale="1">
      <Event presentationTime="10" duration="15" id="1"><scte35:Signal><scte35:Binary>${SCTE_B64}</scte35:Binary></scte35:Signal></Event>
      <Event presentationTime="40" duration="15"><scte35:Signal><scte35:Binary>bm90IHNjdGU=</scte35:Binary></scte35:Signal></Event>
    </EventStream>
    <AdaptationSet contentType="video" mimeType="video/mp4"><InbandEventStream schemeIdUri="urn:scte:scte35:2013:bin"/><Representation id="v" bandwidth="1000" width="640" height="360" codecs="avc1.4d401e"/></AdaptationSet>
  </Period>
</MPD>`,
      'https://example.com/a.mpd',
    );
    expect(mpd?.eventStreams.map((s) => [s.schemeIdUri, s.inband, s.events])).toEqual([
      ['urn:scte:scte35:2014:xml+bin', false, 2],
      ['urn:scte:scte35:2013:bin', true, 0],
    ]);
    const found = checkDashAds(mpd!);
    expect(codes(found)).toEqual(['adFound', 'dashEventNoId', 'adScte35Bad']);
    expect(found[0]?.values?.breaks).toBe(2);
  });
});

describe('track and ad figures', () => {
  it('times track changes after the start-up pick and counts stalls at ad edges', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'x', protocol: 'hls', engine: 'test', startedAt: 0 },
      { type: 'track', t: 10, phase: 'list', kind: 'audio', count: 2 },
      { type: 'track', t: 10, phase: 'list', kind: 'subtitle', count: 1 },
      { type: 'track', t: 20, phase: 'switching', kind: 'audio', label: 'English' },
      { type: 'track', t: 50, phase: 'switched', kind: 'audio', label: 'English' },
      { type: 'track', t: 1000, phase: 'switching', kind: 'audio', label: '한국어' },
      { type: 'track', t: 3600, phase: 'switched', kind: 'audio', label: '한국어' },
      { type: 'track', t: 4000, phase: 'failed', kind: 'subtitle', label: 'English', detail: 'HTTP 404' },
      { type: 'adBreak', t: 5000, id: 'a', start: 30, duration: 15, source: 'daterange' },
      { type: 'adBreak', t: 5100, id: 'a', start: 30, duration: 15, source: 'daterange' },
      { type: 'segment', t: 5200, kind: 'subtitle', level: 0, duration: 6, bytes: 900, tRequest: 5150, tFirstByte: 5190, tEnd: 5200 },
      { type: 'stallStart', t: 6000, position: 45.5 },
      { type: 'stallEnd', t: 6500, position: 45.5 },
      { type: 'stallStart', t: 9000, position: 60 },
    ] as never);
    const s = agg.summary();
    expect(s).toMatchObject({
      audioTrackCount: 2,
      subtitleTrackCount: 1,
      audioTrack: '한국어',
      trackSwitchCount: 1,
      maxTrackSwitchMs: 2600,
      trackFailCount: 1,
      adBreakCount: 1,
      adBoundaryStallCount: 1,
      subtitleSegmentCount: 1,
      segmentCount: 0,
    });
    const kinds = agg.snapshot().log.map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['trackSwitch', 'trackFailed', 'adBreak']));
    const notes = assessPlayback(s, 'vod').notes.map((n) => n.message);
    expect(notes).toEqual(expect.arrayContaining(['noteTrackFailed', 'noteTrackSwitchSlow', 'noteAdBoundaryStall']));
  });

  it('counts a track the viewer picks while the player is still making its own pick', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'x', protocol: 'hls', engine: 'test', startedAt: 0 },
      { type: 'track', t: 10, phase: 'switching', kind: 'audio', label: 'English' },
      { type: 'track', t: 400, phase: 'switching', kind: 'audio', label: 'Korean', requested: true },
      { type: 'track', t: 401, phase: 'switching', kind: 'audio', label: 'Korean' },
      { type: 'track', t: 900, phase: 'switched', kind: 'audio', label: 'Korean' },
    ] as never);
    expect(agg.summary()).toMatchObject({ audioTrack: 'Korean', trackSwitchCount: 1, maxTrackSwitchMs: 500 });
    expect(agg.snapshot().log.map((e) => e.kind)).toEqual(['trackSwitch']);
  });
  it('times a dash.js audio switch it hears about twice', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'x', protocol: 'dash', engine: 'dash.js', startedAt: 0 },
      { type: 'track', t: 10, phase: 'switched', kind: 'audio', label: 'en' },
      { type: 'track', t: 400, phase: 'switching', kind: 'audio', label: 'de', requested: true },
      { type: 'track', t: 675, phase: 'switched', kind: 'audio', label: 'de' },
      { type: 'track', t: 690, phase: 'switched', kind: 'audio', label: 'de' },
    ] as never);
    expect(agg.summary()).toMatchObject({ audioTrack: 'de', trackSwitchCount: 1, maxTrackSwitchMs: 275 });
    expect(agg.snapshot().log.filter((e) => e.kind === 'trackSwitch')).toMatchObject([{ durationMs: 275 }]);
  });
});
