import { describe, expect, it } from 'vitest';
import { loadedManifests, MAX_PAGE_ORIGINS, MAX_PAGE_STREAMS, MAX_SEEDS, pageStreams, type PageScan } from '../src';

const scan = (over: Partial<PageScan>): PageScan => ({ url: 'https://site.example/watch', videos: [], resources: [], ...over });
const res = (name: string, startTime: number) => ({ name, startTime });

describe('streams found on a page', () => {
  it('offers a video element whose own source is a playlist', () => {
    const r = pageStreams([scan({ videos: [{ src: 'https://cdn.example/a/master.m3u8', playing: true, width: 1280, height: 720 }] })]);
    expect(r.streams).toEqual([{ url: 'https://cdn.example/a/master.m3u8', protocol: 'hls', from: 'video', lastLoaded: null, loads: 1 }]);
    expect(r).toMatchObject({ videoCount: 1, mseVideos: 0, playing: true });
  });

  it('finds the playlist of an MSE player on the network, and the multivariant playlist before the ones it may list', () => {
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
    expect(r.streams.map((s) => [s.url, s.under])).toEqual([
      ['https://cdn.example/live/master.m3u8?token=abc', undefined],
      ['https://cdn.example/live/720p/index.m3u8?token=abc', 'https://cdn.example/live/master.m3u8?token=abc'],
    ]);
    expect(r.mseVideos).toBe(1);
  });

  it('still offers a separate stream from the same folder (an ad, then the feature), after the first', () => {
    const r = pageStreams([scan({ resources: [res('https://cdn.example/vod/ad.m3u8', 100), res('https://cdn.example/vod/feature.m3u8', 900)] })]);
    expect(r.streams.map((s) => [s.url, s.under])).toEqual([
      ['https://cdn.example/vod/ad.m3u8', undefined],
      ['https://cdn.example/vod/feature.m3u8', 'https://cdn.example/vod/ad.m3u8'],
    ]);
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
    expect(pageStreams([scan({ videos: [{ src: 'https://site.example/clip.mp4', playing: false, width: 0, height: 0 }], resources: [res('data:x', 1), res('https://site.example/a.css', 2)] })])).toEqual({ streams: [], videoCount: 1, mseVideos: 0, playing: false, origins: ['https://site.example'] });
  });
});

describe('the sites a page streams from', () => {
  it('lists the page first, then the hosts of its playlists and segments, not its images', () => {
    const scan: PageScan = {
      url: 'https://news.example/live#now',
      videos: [{ src: 'blob:https://news.example/abc', playing: true, width: 1280, height: 720 }],
      resources: [
        { name: 'https://img.example/logo.png', startTime: 1 },
        { name: 'https://edge.cdn.example/live/master.m3u8', startTime: 2 },
        { name: 'https://edge.cdn.example/live/720p/seg_1.ts', startTime: 3 },
        { name: 'https://keys.example/k/1.key', startTime: 4 },
        { name: 'https://edge2.cdn.example/live/720p/seg_2.m4s?tok=1', startTime: 5 },
      ],
    };
    expect(pageStreams([scan]).origins).toEqual(['https://news.example', 'https://edge.cdn.example', 'https://keys.example', 'https://edge2.cdn.example']);
  });

  it('keeps no more than the limit', () => {
    const resources = Array.from({ length: 20 }, (_, i) => ({ name: `https://e${i}.cdn.example/s/seg_${i}.ts`, startTime: i }));
    expect(pageStreams([{ url: 'https://p.example/', videos: [], resources }]).origins).toHaveLength(MAX_PAGE_ORIGINS);
  });
});

describe('the playlists a page loaded, for a watch to read again', () => {
  it('lists each playlist and MPD once by full address, the first loaded first, at most MAX_SEEDS', () => {
    const resources = [
      { name: 'https://cdn.example/v/index_720.m3u8?tok=1', startTime: 30 },
      { name: 'https://cdn.example/v/master.m3u8?tok=1', startTime: 10 },
      { name: 'https://cdn.example/v/index_720.m3u8?tok=1', startTime: 90 },
      { name: 'https://cdn.example/v/seg_1.ts', startTime: 40 },
      { name: 'https://other.example/a.mpd#t=1', startTime: 50 },
      { name: 'blob:https://site.example/x', startTime: 1 },
    ];
    expect(loadedManifests(resources)).toEqual(['https://cdn.example/v/master.m3u8?tok=1', 'https://cdn.example/v/index_720.m3u8?tok=1', 'https://other.example/a.mpd']);
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `https://cdn.example/${i}.m3u8`, startTime: i }));
    expect(loadedManifests(many)).toHaveLength(MAX_SEEDS);
  });
});
