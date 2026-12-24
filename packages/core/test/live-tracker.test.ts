import { describe, expect, it } from 'vitest';
import { Aggregator, LiveTracker, NetworkModel, assessNetwork, assessPlayback, type NetRequest, type RawEvent } from '../src';

const session = { type: 'session', t: 0, url: 'https://cdn.example/live.m3u8', protocol: 'hls', engine: 'hls.js' } as RawEvent;

describe('LiveTracker', () => {
  it('reports a playlist that reloads but brings no new segment, once per stop', () => {
    const live = new LiveTracker();
    expect(live.observe(0, 'a', 100, 104, 2)).toEqual([]);
    expect(live.observe(2000, 'a', 101, 105, 2)).toEqual([]);
    expect(live.observe(4000, 'a', 101, 105, 2)).toEqual([]);
    expect(live.observe(6000, 'a', 101, 105, 2)).toEqual([{ kind: 'playlistStalled', t: 6000, stalledMs: 4000, sequence: 105 }]);
    expect(live.observe(8000, 'a', 101, 105, 2)).toEqual([]);
    expect(live.observe(10000, 'a', 102, 106, 2)).toEqual([]);
    expect(live.figures()).toMatchObject({ playlistStallCount: 1, maxNoNewSegmentMs: 8000 });
  });

  it('counts segments that left the window between two close loads', () => {
    const live = new LiveTracker();
    live.observe(0, 'a', 100, 104, 2);
    expect(live.observe(2000, 'a', 108, 112, 2)).toEqual([{ kind: 'playlistSkipped', t: 2000, from: 105, to: 107, count: 3 }]);
    expect(live.figures().playlistSkippedSegments).toBe(3);
  });

  it('leaves out gaps while the player watched another playlist', () => {
    const live = new LiveTracker();
    live.observe(0, 'level:0', 100, 104, 2);
    expect(live.observe(30_000, 'level:0', 115, 119, 2)).toEqual([]);
  });

  it('tells a numbering restart', () => {
    const live = new LiveTracker();
    live.observe(0, 'a', 500, 504, 2);
    expect(live.observe(2000, 'a', 0, 3, 2)).toEqual([{ kind: 'playlistReset', t: 2000, from: 504, to: 3 }]);
    expect(live.figures().playlistResetCount).toBe(1);
  });
});

describe('live playlist changes in the player and the DevTools panel', () => {
  it('logs and diagnoses them in the player', () => {
    const agg = new Aggregator();
    const load = (t: number, first: number, last: number): RawEvent => ({ type: 'playlist', t, key: 'level:0', live: true, targetDuration: 2, firstSequence: first, lastSequence: last });
    agg.push([session, { type: 'live', t: 0, live: true } as never, load(0, 10, 14), load(2000, 11, 15), load(4000, 11, 15), load(6000, 11, 15), load(8000, 20, 24)]);
    const s = agg.summary();
    expect(s).toMatchObject({ playlistStallCount: 1, playlistSkippedSegments: 4 });
    expect(agg.snapshot().log.map((l) => l.kind)).toEqual(expect.arrayContaining(['playlistStalled', 'playlistSkipped']));
    const notes = assessPlayback({ ...s, live: true }, 'live').notes.map((n) => n.message);
    expect(notes).toEqual(expect.arrayContaining(['notePlaylistStalled', 'notePlaylistSkipped']));
  });

  it('reads the page\'s live playlists in the DevTools panel', () => {
    const model = new NetworkModel();
    const playlist = (first: number) => ['#EXTM3U', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${first}`, ...[0, 1, 2].map((i) => `#EXTINF:2,\ns${first + i}.ts`)].join('\n');
    const at = (ms: number, first: number): NetRequest => ({
      url: 'https://cdn.example/v/0.m3u8?token=t',
      status: 200,
      mimeType: 'application/vnd.apple.mpegurl',
      startedAt: 1_000_000 + ms,
      time: 50,
      timings: { wait: 40, receive: 10 },
      bytes: 200,
      content: playlist(first),
    });
    model.push([at(0, 10), at(2000, 10), at(4000, 10), at(6000, 10)]);
    const s = model.summary();
    expect(s.playlistStallCount).toBe(1);
    expect(assessNetwork(s, 'live').notes.map((n) => n.message)).toContain('notePlaylistStalled');
  });
});
