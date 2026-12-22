import { describe, expect, it } from 'vitest';
import { detectProtocol, isStreamUrl, originPatterns, percentile } from '../src';

describe('detectProtocol', () => {
  it('detects HLS and DASH from the path', () => {
    expect(detectProtocol('https://cdn.example.com/live/master.m3u8?token=a')).toBe('hls');
    expect(detectProtocol('https://cdn.example.com/vod/Manifest.MPD')).toBe('dash');
    expect(detectProtocol('https://cdn.example.com/video.mp4')).toBeNull();
    expect(detectProtocol('not a url')).toBeNull();
  });

  it('accepts only http(s) URLs', () => {
    expect(isStreamUrl('https://a.example/x.m3u8')).toBe(true);
    expect(isStreamUrl('file:///x.m3u8')).toBe(false);
    expect(isStreamUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('percentile', () => {
  it('uses nearest rank', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5, 1, 3], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});

describe('originPatterns', () => {
  it('returns one match pattern per host, ignoring ports and non-http URLs', () => {
    expect(
      originPatterns([
        'https://cdn.example.com/a/master.m3u8?t=1',
        'https://cdn.example.com:8443/b/seg1.ts',
        'http://other.example.org/x.mpd',
        'blob:https://x.example/abc',
        'nope',
      ]),
    ).toEqual(['https://cdn.example.com/*', 'http://other.example.org/*']);
  });
});
