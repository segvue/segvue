import { describe, expect, it } from 'vitest';
import { assessNetwork, cacheStatus, cdnOf, DeliveryStats, httpVersionOf, maxAgeOf, NetworkModel, phasesOf, pickDeliveryHeaders, playlistCachedTooLong, type NetRequest } from '../src';

describe('delivery headers', () => {
  it('keeps only cache and CDN headers, in lower case', () => {
    const h = pickDeliveryHeaders([
      { name: 'X-Cache', value: 'Hit from cloudfront' },
      { name: 'Set-Cookie', value: 'secret=1' },
      { name: 'Age', value: '12' },
    ]);
    expect(h).toEqual({ 'x-cache': 'Hit from cloudfront', age: '12' });
  });

  it('reads cache status from the edge that answered', () => {
    expect(cacheStatus({ 'cf-cache-status': 'HIT' })).toBe('hit');
    expect(cacheStatus({ 'x-cache': 'Miss from cloudfront' })).toBe('miss');
    expect(cacheStatus({ 'x-cache': 'MISS, HIT' })).toBe('hit');
    expect(cacheStatus({ 'x-cache': 'TCP_MEM_HIT from a23-1' })).toBe('hit');
    expect(cacheStatus({ 'cf-cache-status': 'EXPIRED' })).toBe('miss');
    expect(cacheStatus({ 'cf-cache-status': 'REVALIDATED' })).toBe('stale');
    expect(cacheStatus({ age: '30' })).toBe('hit');
    expect(cacheStatus({ age: '0' })).toBeNull();
    expect(cacheStatus({})).toBeNull();
  });

  it('names the CDN', () => {
    expect(cdnOf({ 'cf-ray': '8a1-ICN' })).toBe('Cloudflare');
    expect(cdnOf({ 'x-amz-cf-pop': 'ICN54-C1' })).toBe('CloudFront');
    expect(cdnOf({ 'x-served-by': 'cache-nrt-1234-NRT' })).toBe('Fastly');
    expect(cdnOf({ 'x-cache': 'TCP_HIT from a1' })).toBe('Akamai');
    expect(cdnOf({ server: 'Apache' })).toBeNull();
  });

  it('reads max-age, preferring the shared-cache one', () => {
    expect(maxAgeOf({ 'cache-control': 'public, max-age=60, s-maxage=2' })).toBe(2);
    expect(maxAgeOf({ 'cache-control': 'max-age=10' })).toBe(10);
    expect(maxAgeOf({ 'cache-control': 'no-cache' })).toBe(0);
    expect(maxAgeOf({})).toBeNull();
  });

  it('splits TLS out of connect, and reads the HTTP version', () => {
    expect(phasesOf({ blocked: 3, dns: -1, connect: 50, ssl: 30, send: 1, wait: 40, receive: 10 })).toEqual({ queued: 3, dns: 0, connect: 20, tls: 30, send: 1, wait: 40, receive: 10 });
    expect(httpVersionOf('h2')).toBe('HTTP/2');
    expect(httpVersionOf('h3')).toBe('HTTP/3');
    expect(httpVersionOf('http/1.1')).toBe('HTTP/1.1');
    expect(httpVersionOf('')).toBeNull();
  });
});

describe('DeliveryStats', () => {
  const phases = phasesOf({ wait: 20, receive: 5 });
  it('counts hits and misses over segments, leaving the browser cache out', () => {
    const d = new DeliveryStats();
    for (let i = 0; i < 6; i++) d.add({ segment: true, cache: 'hit', cdn: 'Cloudflare', http: 'HTTP/2', phases, ttfbMs: 20, fromCache: false });
    for (let i = 0; i < 2; i++) d.add({ segment: true, cache: 'miss', cdn: 'Cloudflare', http: 'HTTP/2', phases, ttfbMs: 400, fromCache: false });
    d.add({ segment: true, cache: 'hit', cdn: 'Cloudflare', http: 'HTTP/2', phases, ttfbMs: 1, fromCache: true });
    const f = d.figures()!;
    expect(f).toMatchObject({ cdns: ['Cloudflare'], hit: 6, miss: 2, hitRatio: 0.75, medianHitTtfbMs: 20, medianMissTtfbMs: 400, networkRequests: 8, newConnections: 0 });
    expect(f.http).toEqual([{ version: 'HTTP/2', count: 8 }]);
  });

  it('flags a live playlist cached longer than half its target duration', () => {
    expect(playlistCachedTooLong({ playlistMaxAge: 6, playlistTarget: 6 })).toBe(true);
    expect(playlistCachedTooLong({ playlistMaxAge: 2, playlistTarget: 6 })).toBe(false);
    expect(playlistCachedTooLong({ playlistMaxAge: null, playlistTarget: 6 })).toBe(false);
  });
});

describe('NetworkModel delivery', () => {
  const base = { status: 200, time: 100, timings: { blocked: 1, connect: -1, ssl: -1, send: 1, wait: 40, receive: 20 }, bytes: 1000, httpVersion: 'h2' };
  it('reads cache and playlist caching from captured requests', () => {
    const m = new NetworkModel();
    const live = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n#EXTINF:6,\nb.ts\n';
    const reqs: NetRequest[] = [
      { ...base, url: 'https://cdn.example/live.m3u8', mimeType: 'application/vnd.apple.mpegurl', startedAt: 0, content: live, responseHeaders: { 'cache-control': 'max-age=10', 'cf-ray': 'x' } },
      ...Array.from({ length: 6 }, (_, i): NetRequest => ({ ...base, url: `https://cdn.example/s${i}.ts`, mimeType: 'video/mp2t', startedAt: 100 + i, responseHeaders: { 'cf-cache-status': i < 2 ? 'MISS' : 'HIT' } })),
    ];
    m.push(reqs);
    const s = m.summary();
    expect(s.delivery).toMatchObject({ cdns: ['Cloudflare'], hit: 4, miss: 2, playlistMaxAge: 10, playlistTarget: 6 });
    expect(m.snapshot().requests[0]).toMatchObject({ cache: 'miss', http: 'HTTP/2' });
    const a = assessNetwork(s, 'live');
    expect(a.levels.playlistCache).toBe('warn');
    expect(a.levels.cacheHit).toBe('bad');
  });

  it('does not judge playlist caching on a finished (VOD) playlist', () => {
    const m = new NetworkModel();
    const vod = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n#EXT-X-ENDLIST\n';
    m.push([{ ...base, url: 'https://cdn.example/vod.m3u8', mimeType: 'application/vnd.apple.mpegurl', startedAt: 0, content: vod, responseHeaders: { 'cache-control': 'max-age=3600' } }]);
    expect(m.summary().delivery?.playlistMaxAge).toBeNull();
  });
});
