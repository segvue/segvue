import { describe, expect, it } from 'vitest';
import { CaptureRecorder, parseCapture, replayCapture, sanitizeAddress, sanitizeCapture, type PanelCapture, type PlayerCapture } from '../src';

describe('captures', () => {
  it('keeps what the core was fed, up to a limit, and says when it stopped', () => {
    const r = new CaptureRecorder<number>(3);
    r.add([1, 2]);
    r.add([3, 4, 5]);
    expect(r.take()).toEqual([1, 2, 3]);
    expect(r.truncated).toBe(true);
    r.clear();
    expect(r.take()).toEqual([]);
    expect(r.truncated).toBe(false);
  });

  it('takes tokens off addresses but keeps CMCD, which the core reads', () => {
    expect(sanitizeAddress('https://cdn.example/a/seg1.ts?token=abc&exp=9#x')).toBe('https://cdn.example/a/seg1.ts');
    expect(sanitizeAddress('https://cdn.example/seg.m4s?sig=1&CMCD=br%3D3200%2Cot%3Dv')).toBe('https://cdn.example/seg.m4s?CMCD=br%3D3200%2Cot%3Dv');
    expect(sanitizeAddress('https://cdn.example/seg.m4s')).toBe('https://cdn.example/seg.m4s');
  });

  it('cleans every address, manifest and header in a capture, and drops secret headers', () => {
    const panel: PanelCapture = {
      format: 'segvue-capture',
      formatVersion: 1,
      appVersion: 'test',
      source: 'panel',
      goal: 'auto',
      requests: [
        {
          url: 'https://cdn.example/index.m3u8?token=secret',
          status: 200,
          mimeType: 'application/vnd.apple.mpegurl',
          startedAt: 1,
          time: 10,
          timings: {},
          bytes: 10,
          content: '#EXTM3U\n#EXTINF:4,\nseg0.ts?token=secret\n#EXT-X-ENDLIST\n',
          responseHeaders: { 'x-cache': 'HIT', 'set-cookie': 'a=b' },
        },
      ],
    };
    const clean = sanitizeCapture(panel);
    const text = JSON.stringify(clean);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('set-cookie');
    expect(clean.requests[0]?.responseHeaders).toEqual({ 'x-cache': 'HIT' });
    expect(clean.requests[0]?.content).toContain('seg0.ts\n');
    // The original is left as it was.
    expect(panel.requests[0]?.url).toContain('token=secret');

    const player: PlayerCapture = {
      format: 'segvue-capture',
      formatVersion: 1,
      appVersion: 'test',
      source: 'player',
      goal: 'auto',
      events: [
        { type: 'session', t: 0, url: 'https://cdn.example/m.mpd?sig=secret', protocol: 'dash', engine: 'dash.js' },
        { type: 'error', t: 5, fatal: false, category: 'net', code: 'x', url: 'https://cdn.example/s.m4s?sig=secret', status: 403 },
      ],
    };
    expect(JSON.stringify(sanitizeCapture(player))).not.toContain('secret');
  });

  it('reads back only captures this version understands', () => {
    const c: PlayerCapture = { format: 'segvue-capture', formatVersion: 1, appVersion: 'test', source: 'player', goal: 'auto', events: [] };
    expect(parseCapture(JSON.stringify(c))).toEqual(c);
    expect(parseCapture(JSON.stringify({ ...c, formatVersion: 99 }))).toBeNull();
    expect(parseCapture(JSON.stringify({ ...c, source: 'other' }))).toBeNull();
    expect(parseCapture('not json')).toBeNull();
    expect(replayCapture(c).verdict.state).toBe('waiting');
  });
});
