import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { codecFamily, probeSegment } from '../src/media-probe';

// Made with ffmpeg; the expected values are what ffprobe reports for the same files.
const dir = fileURLToPath(new URL('./fixtures/segments/', import.meta.url));
const read = (f: string) => new Uint8Array(readFileSync(dir + f));

describe('segment probe', () => {
  it('reads an MPEG-TS segment: codecs, start, length, keyframe', () => {
    const p = probeSegment(read('seg_1.m2t'));
    expect(p.container).toBe('ts');
    expect(p.codecs).toEqual(['avc', 'mp4a']);
    expect(p.start).toBeCloseTo(3.421333, 4);
    expect(p.duration).toBeCloseTo(2, 3);
    expect(p.keyframeStart).toBe(true);
  });

  it('tells HEVC apart and finds its IRAP picture', () => {
    const p = probeSegment(read('hevc.m2t'));
    expect(p.codecs).toEqual(['hevc']);
    expect(p.keyframeStart).toBe(true);
  });

  it('notices a segment that opens on a P frame', () => {
    expect(probeSegment(read('nokey.m2t')).keyframeStart).toBe(false);
  });

  it('reads fragmented MP4 with its init segment', () => {
    const init = read('init.mp4');
    const first = probeSegment(read('out0.m4s'), init);
    const second = probeSegment(read('out1.m4s'), init);
    expect(first).toEqual({ container: 'fmp4', codecs: ['avc', 'mp4a'], start: 0, duration: 2, keyframeStart: true });
    expect(second.start).toBe(2);
    expect(second.duration).toBe(2);
  });

  it('cannot time fragmented MP4 without its init segment', () => {
    const p = probeSegment(read('out1.m4s'));
    expect(p.container).toBe('fmp4');
    expect(p.start).toBeNull();
  });

  it('does not take other bytes for media', () => {
    expect(probeSegment(new TextEncoder().encode('<html>not found</html>')).container).toBe('unknown');
  });

  it('maps CODECS entries to families', () => {
    expect(codecFamily('avc1.64001f')).toBe('avc');
    expect(codecFamily('avc3.4d401e')).toBe('avc');
    expect(codecFamily('hev1.1.6.L93.B0')).toBe('hevc');
    expect(codecFamily('mp4a.40.2')).toBe('mp4a');
    expect(codecFamily('ec-3')).toBe('ec-3');
    expect(codecFamily('stpp.ttml.im1t')).toBeNull();
  });
});
