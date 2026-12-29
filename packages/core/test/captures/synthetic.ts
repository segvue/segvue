import type { Capture, NetRequest, PanelCapture, PlayerCapture, RawEvent } from '../../src';

/**
 * Small made-up sessions, each for one case that a past review found or that
 * the 1.2.0 plan changes on purpose. Their recorded results sit in
 * test/baseline beside the real-stream captures.
 */

const APP = '1.1.2';

function player(note: string, events: RawEvent[], goal: PlayerCapture['goal'] = 'auto'): PlayerCapture {
  return { format: 'segvue-capture', formatVersion: 1, appVersion: APP, source: 'player', goal, note, events };
}

function panel(note: string, requests: NetRequest[], goal: PanelCapture['goal'] = 'auto'): PanelCapture {
  return { format: 'segvue-capture', formatVersion: 1, appVersion: APP, source: 'panel', goal, note, requests };
}

// ---- Player -----------------------------------------------------------------

const LADDER: RawEvent = {
  type: 'ladder',
  t: 0,
  renditions: [
    { index: 0, kind: 'main', bitrate: 800_000, width: 640, height: 360 },
    { index: 1, kind: 'main', bitrate: 2_500_000, width: 1280, height: 720 },
    { index: 2, kind: 'main', bitrate: 5_000_000, width: 1920, height: 1080 },
  ],
};

function start(url: string, protocol: 'hls' | 'dash' = 'hls'): RawEvent[] {
  return [
    { type: 'session', t: 0, url, protocol, engine: protocol === 'hls' ? 'hls.js' : 'dash.js' },
    { type: 'manifest', t: 120, tRequest: 20 },
    LADDER,
    { type: 'playRequest', t: 150 },
  ];
}

/** Segments of 4 s at a level, loaded back to back from `from` ms, with a sample each second. */
function play(from: number, seconds: number, level = 2, opts: { stallsAt?: Array<[number, number]>; live?: boolean } = {}): RawEvent[] {
  const out: RawEvent[] = [];
  const bitrate = [800_000, 2_500_000, 5_000_000][level] ?? 5_000_000;
  for (let i = 0; i * 4 < seconds; i += 1) {
    const tRequest = from + i * 4000;
    const bytes = Math.round((bitrate * 4) / 8);
    out.push({ type: 'segment', t: tRequest + 600, kind: 'main', level, duration: 4, bytes, tRequest, tFirstByte: tRequest + 80, tEnd: tRequest + 600, bwEstimate: 20_000_000, start: i * 4, sn: i });
  }
  for (let s = 0; s <= seconds; s += 1) {
    out.push({ type: 'sample', t: from + s * 1000, position: s, bufferAhead: 12, playing: true, levelBitrate: bitrate, bwEstimate: 20_000_000 });
  }
  for (const [at, ms] of opts.stallsAt ?? []) {
    out.push({ type: 'stallStart', t: from + at, position: at / 1000 }, { type: 'stallEnd', t: from + at + ms, position: at / 1000 });
  }
  return out.sort((a, b) => a.t - b.t);
}

function vodPlaylist(): RawEvent {
  return { type: 'playlist', t: 200, live: false, targetDuration: 4, key: 'main:2', tRequest: 130 } as RawEvent;
}

function downs(from: number): RawEvent[] {
  // Three of these are drops: 2 → 1, 2 → 1 and 2 → 0.
  return [
    { type: 'levelSwitch', t: from - 1000, kind: 'main', to: 2 },
    { type: 'levelSwitch', t: from, kind: 'main', to: 1 },
    { type: 'levelSwitch', t: from + 4000, kind: 'main', to: 2 },
    { type: 'levelSwitch', t: from + 8000, kind: 'main', to: 1 },
    { type: 'levelSwitch', t: from + 12_000, kind: 'main', to: 2 },
    { type: 'levelSwitch', t: from + 16_000, kind: 'main', to: 0 },
  ];
}

function liveMpd(from: number, count: number): string {
  return `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S">
  <Period id="p" start="PT0S">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
      <SegmentTemplate timescale="1000" media="v-$Number$.m4s" startNumber="${from}">
        <SegmentTimeline><S t="${from * 2000}" d="2000" r="${count - 1}"/></SegmentTimeline>
      </SegmentTemplate>
      <Representation id="v1" bandwidth="1000000" codecs="avc1.4d401f"/>
    </AdaptationSet>
  </Period>
</MPD>`;
}

const HLS = 'https://cdn.example/vod/master.m3u8';

export const PLAYER_CASES: Record<string, PlayerCapture> = {
  'player-hls-vod-clean': player('HLS VOD that plays without a problem', [...start(HLS), vodPlaylist(), { type: 'startup', t: 900 }, ...play(200, 60)]),
  'player-short-stalls-3x100-with-drops': player('Three 100 ms stalls and quality drops: rebuffering, not a short stall', [
    ...start(HLS),
    vodPlaylist(),
    { type: 'startup', t: 900 },
    ...play(200, 60, 2, { stallsAt: [[10_000, 100], [20_000, 100], [30_000, 100]] }),
    ...downs(5000),
  ]),
  'player-short-stalls-2x100-with-drops': player('Two 100 ms stalls and quality drops: the drops decide', [
    ...start(HLS),
    vodPlaylist(),
    { type: 'startup', t: 900 },
    ...play(200, 60, 2, { stallsAt: [[10_000, 100], [20_000, 100]] }),
    ...downs(5000),
  ]),
  'player-short-stalls-2x130-with-drops': player('Two 130 ms stalls, 260 ms in all, with quality drops', [
    ...start(HLS),
    vodPlaylist(),
    { type: 'startup', t: 900 },
    ...play(200, 60, 2, { stallsAt: [[10_000, 130], [20_000, 130]] }),
    ...downs(5000),
  ]),
  'player-ad-edge-tiny-stall': player('A 36 ms stall at an ad break', [
    ...start(HLS),
    vodPlaylist(),
    { type: 'startup', t: 900 },
    { type: 'adBreak', t: 20_000, id: 'ad1', start: 20, duration: 15, source: 'daterange' },
    ...play(200, 60, 2, { stallsAt: [[19_850, 36]] }),
  ]),
  'player-start-404': player('The manifest answers 404', [
    { type: 'session', t: 0, url: HLS, protocol: 'hls', engine: 'hls.js' },
    { type: 'playRequest', t: 10 },
    { type: 'error', t: 300, fatal: true, category: 'networkError', code: 'manifestLoadError', url: HLS, status: 404 },
  ]),
  'player-hls-live-stuck': player('A live playlist that stops growing for 20 s', [
    { type: 'session', t: 0, url: 'https://cdn.example/live/master.m3u8', protocol: 'hls', engine: 'hls.js' },
    { type: 'manifest', t: 120, tRequest: 20 },
    LADDER,
    { type: 'playRequest', t: 150 },
    { type: 'startup', t: 900 },
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i): RawEvent => ({ type: 'playlist', t: 200 + i * 4000, live: true, targetDuration: 4, key: 'main:2', firstSequence: 10, lastSequence: i < 3 ? 15 + i : 17 })),
    ...play(200, 30),
  ]),
  'player-dash-425-given-up': player('dash.js gives up on two segments the edge answered 425, then plays on', [
    ...start('https://cdn.example/live.mpd', 'dash'),
    { type: 'startup', t: 900 },
    ...play(200, 20),
    ...[24, 28].map((at, i): RawEvent => ({ type: 'segmentAbandoned', t: 21_000 + i * 600, kind: 'main', level: 2, bytes: 0, tRequest: 20_500 + i * 600, tEnd: 21_000 + i * 600, reason: 'failed', start: at, duration: 4, sn: 6 + i, url: `https://cdn.example/seg${6 + i}.m4s`, status: 425 })),
    { type: 'segmentAbandoned', t: 22_500, kind: 'main', level: 2, bytes: 1000, tRequest: 22_000, tEnd: 22_500, reason: 'failed', start: 32, duration: 4, sn: 8, url: 'https://cdn.example/seg8.m4s', status: 404 },
  ]),
  'player-dash-mpd-repeats-then-moves': player('A live MPD that stays the same for 8 s, moves on, then comes 9 s late', [
    { type: 'session', t: 0, url: 'https://cdn.example/live.mpd', protocol: 'dash', engine: 'dash.js' },
    ...[0, 2000, 4000, 6000, 8000].map((t): RawEvent => ({ type: 'mpd', t, url: 'https://cdn.example/live.mpd', text: liveMpd(50, 5) })),
    ...[10_000, 12_000].map((t, i): RawEvent => ({ type: 'mpd', t, url: 'https://cdn.example/live.mpd', text: liveMpd(51 + i, 5) })),
    { type: 'mpd', t: 21_000, url: 'https://cdn.example/live.mpd', text: liveMpd(53, 5) },
  ]),
  'player-dash-mpd-new-address': player('The same MPD text read from a second address', [
    { type: 'session', t: 0, url: 'https://cdn.example/live.mpd', protocol: 'dash', engine: 'dash.js' },
    ...[0, 2000, 4000].map((t): RawEvent => ({ type: 'mpd', t, url: 'https://cdn.example/live.mpd', text: liveMpd(50, 5) })),
    ...[6000, 8000].map((t): RawEvent => ({ type: 'mpd', t, url: 'https://edge2.example/live.mpd', text: liveMpd(50, 5) })),
  ]),
  'player-hls-failed-then-retried': player('hls.js reports a failed segment as a failed download and an error, then gets it', [
    ...start('https://cdn.example/v/index.m3u8'),
    vodPlaylist(),
    { type: 'startup', t: 900 },
    ...play(200, 20),
    { type: 'segmentAbandoned', t: 21_000, kind: 'main', level: 2, bytes: 0, tRequest: 20_800, tEnd: 21_000, reason: 'failed', start: 24, duration: 4, sn: 6, url: 'https://cdn.example/v/seg6.ts', status: 503 },
    { type: 'error', t: 21_000, fatal: false, category: 'networkError', code: 'fragLoadError', url: 'https://cdn.example/v/seg6.ts', status: 503 },
    { type: 'segment', t: 21_900, kind: 'main', level: 2, duration: 4, bytes: 2_500_000, tRequest: 21_300, tFirstByte: 21_380, tEnd: 21_900, bwEstimate: 20_000_000, start: 24, sn: 6 },
  ]),
  'player-dash-same-mpd': player('A live MPD that comes back the same, every 2 s for 10 s', [
    { type: 'session', t: 0, url: 'https://cdn.example/live.mpd', protocol: 'dash', engine: 'dash.js' },
    ...[0, 2000, 4000, 6000, 8000, 10_000].map((t): RawEvent => ({ type: 'mpd', t, url: 'https://cdn.example/live.mpd', text: liveMpd(50, 5) })),
  ]),
};

// ---- Panel ------------------------------------------------------------------

let clock = 1_000_000;
function req(url: string, status: number, opts: Partial<NetRequest> & { waitMs?: number } = {}): NetRequest {
  clock += 100;
  const wait = opts.waitMs ?? 40;
  const { waitMs: _w, ...rest } = opts;
  return {
    url,
    status,
    mimeType: /\.m3u8$/.test(url) ? 'application/vnd.apple.mpegurl' : /\.mpd$/.test(url) ? 'application/dash+xml' : 'video/mp2t',
    startedAt: clock,
    time: wait + 60,
    timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait, receive: 59 },
    bytes: status === 200 ? 1_000_000 : 0,
    ...rest,
  };
}
const seg = (i: number, status = 200, opts: Partial<NetRequest> & { waitMs?: number } = {}) => req(`https://cdn.example/v/seg${i}.ts`, status, opts);
const VOD_PLAYLIST = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg0.ts\n#EXTINF:4,\nseg1.ts\n#EXTINF:4,\nseg2.ts\n#EXT-X-ENDLIST\n';

function panelCases(): Record<string, PanelCapture> {
  clock = 1_000_000;
  return {
    'panel-retry-403-then-200': panel('The same segment refused once, then served', [seg(0), req('https://cdn.example/v/seg1.ts', 403), req('https://cdn.example/v/seg1.ts', 200), seg(2)]),
    'panel-204-302-304': panel('Answers with no media body: 204, 302 and 304', [seg(0), seg(1, 204), seg(2, 302), seg(3, 304), seg(4)]),
    'panel-425x3-then-200': panel('Three 425s, then the segment', [seg(0, 425), seg(0, 425), seg(0, 425), seg(0)]),
    'panel-200-then-425x3': panel('A segment, then three 425s', [seg(0), seg(1, 425), seg(1, 425), seg(1, 425)]),
    'panel-same-mpd': panel(
      'A live MPD that comes back the same, every 2 s for 10 s',
      [0, 1, 2, 3, 4, 5].map((i) => ({ ...req('https://cdn.example/live.mpd', 200, { content: liveMpd(50, 5) }), startedAt: 2_000_000 + i * 2000 })),
    ),
    'panel-failures-0-0-403': panel('Most failures got no answer', [seg(0), seg(1, 0), seg(2, 0), seg(3, 403), seg(4)]),
    'panel-slow-first-byte-with-425': panel('Slow first bytes, and a slower 425 left out of the figures', [...[0, 1, 2, 3, 4].map((i) => seg(i, 200, { waitMs: 1500 })), seg(5, 425, { waitMs: 5000 })]),
    'panel-cancelled-and-no-answer': panel('One request the page called off, one that got no answer', [seg(0), seg(1, 0, { cancelled: true }), seg(2, 0), seg(3)]),
    'panel-status-edges': panel('Redirects, 205, an interim 103, 599 and a status past the table', [seg(0), seg(1, 301), seg(2, 307), seg(3, 205), seg(4, 103), seg(5, 599), seg(6, 600), seg(7)]),
    'panel-mpd-repeats-then-moves': panel('A live MPD the same for 8 s, then moving, then 9 s late', [
      ...[0, 1, 2, 3, 4].map((i) => ({ ...req('https://cdn.example/live.mpd', 200, { content: liveMpd(50, 5) }), startedAt: 3_000_000 + i * 2000 })),
      ...[0, 1].map((i) => ({ ...req('https://cdn.example/live.mpd', 200, { content: liveMpd(51 + i, 5) }), startedAt: 3_010_000 + i * 2000 })),
      { ...req('https://cdn.example/live.mpd', 200, { content: liveMpd(53, 5) }), startedAt: 3_021_000 },
    ]),
    'panel-mpd-new-address': panel('The same MPD text read from a second address', [
      ...[0, 1, 2].map((i) => ({ ...req('https://cdn.example/live.mpd', 200, { content: liveMpd(50, 5) }), startedAt: 4_000_000 + i * 2000 })),
      ...[3, 4].map((i) => ({ ...req('https://edge2.example/live.mpd', 200, { content: liveMpd(50, 5) }), startedAt: 4_000_000 + i * 2000 })),
    ]),
    'panel-vod-425': panel('A 425 on a stream that is not live', [req('https://cdn.example/v/index.m3u8', 200, { content: VOD_PLAYLIST, bytes: 200 }), seg(0), seg(1, 425), seg(1)]),
  };
}

export function syntheticCases(): Record<string, Capture> {
  return { ...PLAYER_CASES, ...panelCases() };
}
