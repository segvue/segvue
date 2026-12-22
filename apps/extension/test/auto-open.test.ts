import { describe, expect, it } from 'vitest';
import { STREAM_URL_REGEX, buildAutoOpenRule } from '../src/lib/auto-open';

// JS RegExp is a superset of the RE2 features used here.
const re = new RegExp(STREAM_URL_REGEX);

describe('auto-open rule', () => {
  it('matches HLS and DASH manifest URLs with or without a query', () => {
    for (const url of [
      'https://cdn.example.com/live/master.m3u8',
      'http://cdn.example.com/vod/index.M3U8?token=abc&x=1',
      'https://cdn.example.com/a/playlist.m3u',
      'https://cdn.example.com/dash/stream.mpd',
      'https://cdn.example.com/dash/Manifest.MPD?start=0',
    ]) {
      expect(re.test(url), url).toBe(true);
    }
  });

  it('ignores other URLs', () => {
    for (const url of [
      'https://example.com/',
      'https://example.com/video.mp4',
      'https://example.com/page?file=master.m3u8',
      'https://example.com/m3u8/index.html',
      'https://example.com/a.mpd.html',
      'ftp://example.com/a.m3u8',
      'https://example.com/a.m3u8#frag',
    ]) {
      expect(re.test(url), url).toBe(false);
    }
  });

  it('redirects to the player page with the stream URL in the hash', () => {
    const rule = buildAutoOpenRule('chrome-extension://abc/player.html');
    expect(rule.action.redirect?.regexSubstitution).toBe('chrome-extension://abc/player.html#\\0');
    expect(rule.condition.resourceTypes).toEqual(['main_frame']);
  });
});
