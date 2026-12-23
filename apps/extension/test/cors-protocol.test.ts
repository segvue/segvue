import { describe, expect, it } from 'vitest';
import { isProbeRequest, isProbeResult, probeable } from '../src/player/cors-protocol';

describe('CORS probe messages', () => {
  it('asks only about https and local addresses', () => {
    expect(probeable('https://cdn.example.com/a.m3u8')).toBe(true);
    expect(probeable('http://127.0.0.1:8080/a.m3u8')).toBe(true);
    expect(probeable('http://localhost/a.mpd')).toBe(true);
    // Plain http fails on https sites as mixed content, whatever its CORS headers.
    expect(probeable('http://cdn.example.com/a.m3u8')).toBe(false);
    expect(probeable('blob:https://x/1')).toBe(false);
    expect(probeable('not a url')).toBe(false);
  });

  it('accepts only well-formed messages', () => {
    expect(isProbeRequest({ type: 'segvue-cors-probe', id: 1, url: 'https://a/b' })).toBe(true);
    expect(isProbeRequest({ type: 'segvue-cors-probe', id: 1, url: 'file:///etc/passwd' })).toBe(false);
    expect(isProbeRequest({ type: 'segvue-cors-probe', id: '1', url: 'https://a/b' })).toBe(false);
    expect(isProbeResult({ type: 'segvue-cors-result', id: 2, result: 'blocked' })).toBe(true);
    expect(isProbeResult({ type: 'segvue-cors-result', id: 2, result: 'maybe' })).toBe(false);
    expect(isProbeResult(null)).toBe(false);
  });
});
