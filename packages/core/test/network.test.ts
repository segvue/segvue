import { describe, expect, it } from 'vitest';
import { NetworkModel, classifyRequest, networkRequestsCsv, ttfbFromTimings, type NetRequest } from '../src';

const req = (over: Partial<NetRequest>): NetRequest => ({
  url: 'https://cdn.example/x',
  status: 200,
  mimeType: '',
  startedAt: 1_000_000,
  time: 100,
  timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 40, receive: 59 },
  bytes: 1000,
  ...over,
});

describe('classifyRequest', () => {
  it('recognises manifests and segments', () => {
    expect(classifyRequest('https://a/master.m3u8?x=1', '')).toBe('hlsManifest');
    expect(classifyRequest('https://a/playlist', 'application/vnd.apple.mpegurl')).toBe('hlsManifest');
    expect(classifyRequest('https://a/stream.mpd', '')).toBe('dashManifest');
    expect(classifyRequest('https://a/seg-12.ts', 'video/mp2t')).toBe('segment');
    expect(classifyRequest('https://a/chunk-stream0-00001.m4s', '')).toBe('segment');
    expect(classifyRequest('https://a/app.js', 'text/javascript')).toBeNull();
    expect(classifyRequest('https://a/logo.png', 'image/png')).toBeNull();
  });
});

describe('ttfbFromTimings', () => {
  it('sums connection, send and wait, leaving out the browser queue and -1', () => {
    expect(ttfbFromTimings({ blocked: 2, dns: -1, connect: 10, send: 1, wait: 40, receive: 100 })).toBe(51);
  });
});

describe('NetworkModel', () => {
  it('uses durations from a captured media playlist to compute headroom', () => {
    const model = new NetworkModel();
    model.push([
      req({
        url: 'https://cdn.example/v/720p.m3u8',
        mimeType: 'application/vnd.apple.mpegurl',
        content: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg1.ts?token=a\n#EXTINF:4.0,\nseg2.ts\n',
        startedAt: 1_000_000,
      }),
      // 4 s segment in 2 s -> headroom 2
      req({ url: 'https://cdn.example/v/seg1.ts?token=b', startedAt: 1_000_500, time: 2000, bytes: 1_000_000 }),
      // 4 s segment in 5 s -> slow
      req({ url: 'https://cdn.example/v/seg2.ts', startedAt: 1_003_000, time: 5000, bytes: 1_000_000 }),
      req({ url: 'https://cdn.example/v/seg3.ts', startedAt: 1_009_000, status: 404, bytes: 0 }),
    ]);
    const snap = model.snapshot();
    expect(snap.manifests).toEqual([
      expect.objectContaining({ kind: 'hlsManifest', playlistType: 'media', at: 1_000_000 }),
    ]);
    expect(snap.requests.map((r) => r.headroom)).toEqual([2, 0.8, null]);
    expect(snap.requests[0]).toMatchObject({ at: 1_000_500, ttfbMs: 41, throughputBps: 4_000_000, duration: 4 });
    expect(snap.summary).toMatchObject({ requestCount: 4, segmentCount: 2, failedCount: 1, slowCount: 1, minHeadroom: 0.8 });
    expect(model.bodyFor('https://cdn.example/v/720p.m3u8')).toContain('#EXTM3U');
  });

  it('ignores unrelated requests and resets', () => {
    const model = new NetworkModel();
    model.push([req({ url: 'https://a/app.js', mimeType: 'text/javascript' })]);
    expect(model.snapshot().summary.requestCount).toBe(0);
    model.push([req({ url: 'https://a/s.ts' })]);
    model.reset();
    expect(model.snapshot().requests).toHaveLength(0);
    expect(model.snapshot().observed).toBeNull();
  });

  it('exports requests as CSV', () => {
    const model = new NetworkModel();
    model.push([req({ url: 'https://a/s.ts?a=1,b' })]);
    const csv = networkRequestsCsv(model.snapshot().requests, model.snapshot().observed!.startedAt, true).text.split('\r\n');
    expect(csv[0]).toBe('t_ms,kind,status,bytes,ttfb_ms,download_ms,throughput_bps,duration_s,headroom,cdn_cache,http,url');
    expect(csv[1]).toBe('0,segment,200,1000,41,100,80000,,,,,"https://a/s.ts?a=1,b"');
    // By default the query, where signed tokens sit, is left out.
    expect(networkRequestsCsv(model.snapshot().requests, model.snapshot().observed!.startedAt).text.split('\r\n')[1]).toBe('0,segment,200,1000,41,100,80000,,,,,https://a/s.ts');
  });
});
