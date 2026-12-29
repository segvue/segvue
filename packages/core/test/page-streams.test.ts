import { describe, expect, it } from 'vitest';
import { MAX_PAGE_STREAMS, pageStreams, type PageScan } from '../src';

const scan = (over: Partial<PageScan>): PageScan => ({ url: 'https://site.example/watch', videos: [], resources: [], ...over });
const res = (name: string, startTime: number) => ({ name, startTime });

describe('streams found on a page', () => {
  it('offers a video element whose own source is a playlist', () => {
    const r = pageStreams([scan({ videos: [{ src: 'https://cdn.example/a/master.m3u8', playing: true, width: 1280, height: 720 }] })]);
    expect(r.streams).toEqual([{ url: 'https://cdn.example/a/master.m3u8', protocol: 'hls', from: 'video', lastLoaded: null, loads: 1 }]);
    expect(r).toMatchObject({ videoCount: 1, mseVideos: 0, playing: true });
  });

  it('finds the playlist of an MSE player on the network, and the multivariant playlist over the ones it lists', () => {
    const r = pageStreams([
      scan({
        videos: [{ src: 'blob:https://site.example/9b1c', playing: true, width: 0, height: 0 }],
        resources: [
          res('https://site.example/app.js', 10),
          res('https://cdn.example/live/master.m3u8?token=abc', 100),
          res('https://cdn.example/live/720p/index.m3u8?token=abc', 150),
          res('https://cdn.example/live/720p/index.m3u8?token=abc', 2150),
          res('https://cdn.example/live/720p/seg1.ts', 200),
        ],
      }),
    ]);
    expect(r.streams.map((s) => s.url)).toEqual(['https://cdn.example/live/master.m3u8?token=abc']);
    expect(r.mseVideos).toBe(1);
  });

  it('keeps a live media playlist alone when no multivariant playlist came first', () => {
    const r = pageStreams([scan({ resources: [res('https://cdn.example/live/index.m3u8', 100), res('https://cdn.example/live/index.m3u8', 2100)] })]);
    expect(r.streams).toEqual([{ url: 'https://cdn.example/live/index.m3u8', protocol: 'hls', from: 'network', lastLoaded: 2100, loads: 2 }]);
  });

  it('lists DASH and HLS from several frames, video sources first, then newest, at most a few', () => {
    const many = Array.from({ length: 12 }, (_, i) => res(`https://cdn${i}.example/s${i}/stream.mpd`, i * 10));
    const r = pageStreams([scan({ resources: many }), scan({ url: 'https://player.example/embed', videos: [{ src: 'https://cdn.example/v.mpd#t=10', playing: false, width: 0, height: 0 }] })]);
    expect(r.streams).toHaveLength(MAX_PAGE_STREAMS);
    expect(r.streams[0]).toMatchObject({ url: 'https://cdn.example/v.mpd', protocol: 'dash', from: 'video' });
    expect(r.streams[1]!.url).toBe('https://cdn11.example/s11/stream.mpd');
  });

  it('finds nothing in a page without streams', () => {
    expect(pageStreams([scan({ videos: [{ src: 'https://site.example/clip.mp4', playing: false, width: 0, height: 0 }], resources: [res('data:x', 1), res('https://site.example/a.css', 2)] })])).toEqual({ streams: [], videoCount: 1, mseVideos: 0, playing: false });
  });
});
