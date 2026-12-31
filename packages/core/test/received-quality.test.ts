import { describe, expect, it } from 'vitest';
import { NetworkModel, type NetRequest } from '../src';

let at = 1_000_000;
const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({
  url,
  status: 200,
  mimeType: '',
  startedAt: (at += 1000),
  time: 200,
  timings: { blocked: 0, send: 0, wait: 50, receive: 150 },
  bytes: 500_000,
  ...over,
});

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=3000000,AVERAGE-BANDWIDTH=2800000,RESOLUTION=1280x720
720p/index.m3u8?tok=a
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360
360p/index.m3u8
`;
const media = (rung: string) => `#EXTM3U
#EXT-X-TARGETDURATION:4
#EXT-X-PLAYLIST-TYPE:VOD
#EXTINF:4.0,
${rung}_0.ts
#EXTINF:4.0,
${rung}_1.ts
#EXT-X-ENDLIST
`;

describe('the quality of the segments received', () => {
  it('follows HLS segments to their variant through the playlists read', () => {
    const m = new NetworkModel();
    m.push([
      req('https://cdn.example/live/master.m3u8', { content: MASTER }),
      req('https://cdn.example/live/720p/index.m3u8?tok=b', { content: media('a') }),
      req('https://cdn.example/live/360p/index.m3u8', { content: media('b') }),
      req('https://cdn.example/live/720p/a_0.ts'),
      req('https://cdn.example/live/360p/b_0.ts'),
      req('https://cdn.example/live/720p/a_1.ts'),
    ]);
    const s = m.summary();
    expect(s).toMatchObject({ receivedBitrate: 2_800_000, receivedWidth: 1280, receivedHeight: 720, receivedSwitches: 2, receivedDownswitches: 1 });
    // The playlists also give the segments their length, so headroom is known.
    expect(m.snapshot().requests.map((r) => r.duration)).toEqual([4, 4, 4]);
  });

  it('says nothing before a segment can be matched, and leaves failed ones out', () => {
    const m = new NetworkModel();
    m.push([req('https://cdn.example/x/seg_1.ts')]);
    expect(m.summary().receivedSwitches).toBeUndefined();
    m.push([
      req('https://cdn.example/live/master.m3u8', { content: MASTER }),
      req('https://cdn.example/live/360p/index.m3u8', { content: media('b') }),
      req('https://cdn.example/live/360p/b_0.ts', { status: 404 }),
    ]);
    expect(m.summary().receivedSwitches).toBeUndefined();
  });

  it('reads DASH representations from the MPD, video only', () => {
    const mpd = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT8S" minBufferTime="PT2S">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <SegmentTemplate media="$RepresentationID$/seg_$Number$.m4s" initialization="$RepresentationID$/init.mp4" duration="4" startNumber="1"/>
      <Representation id="v1080" bandwidth="5000000" width="1920" height="1080"/>
      <Representation id="v480" bandwidth="1200000" width="854" height="480"/>
    </AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4">
      <SegmentTemplate media="$RepresentationID$/seg_$Number$.m4s" duration="4" startNumber="1"/>
      <Representation id="a128" bandwidth="128000"/>
    </AdaptationSet>
  </Period>
</MPD>`;
    const m = new NetworkModel();
    m.push([
      req('https://cdn.example/vod/manifest.mpd', { content: mpd }),
      req('https://cdn.example/vod/v480/seg_1.m4s'),
      req('https://cdn.example/vod/a128/seg_1.m4s'),
      req('https://cdn.example/vod/v1080/seg_2.m4s'),
    ]);
    expect(m.summary()).toMatchObject({ receivedBitrate: 5_000_000, receivedHeight: 1080, receivedSwitches: 1, receivedDownswitches: 0 });
  });
});

describe('playlists read again from before a network watch (seeds)', () => {
  it('tells the quality received from playlists the page loaded before, and counts none of them', () => {
    const m = new NetworkModel();
    m.push([
      req('https://cdn.example/live/master.m3u8', { content: MASTER, seed: true, bytes: 0, time: 0 }),
      req('https://cdn.example/live/720p/index.m3u8?tok=b', { content: media('a'), seed: true, bytes: 0, time: 0 }),
      req('https://cdn.example/live/720p/a_0.ts'),
    ]);
    const s = m.summary();
    expect(s).toMatchObject({ receivedBitrate: 2_800_000, receivedHeight: 720, requestCount: 1 });
    expect(m.snapshot().manifests).toEqual([]);
    expect(m.snapshot().requests.map((r) => r.duration)).toEqual([4]);
  });

  it('reads nothing from a seed without a body, or one that is a segment', () => {
    const m = new NetworkModel();
    m.push([req('https://cdn.example/live/master.m3u8', { seed: true }), req('https://cdn.example/live/720p/a_0.ts', { seed: true })]);
    expect([m.summary().requestCount, m.snapshot().requests.length, m.snapshot().manifests.length]).toEqual([0, 0, 0]);
  });
});
