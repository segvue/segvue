import { describe, expect, it } from 'vitest';
import { droppedShare, pageVideoState, upscale, type PageVideo } from '../src/devtools/page-video';

const video: PageVideo = {
  count: 1,
  currentTime: 12,
  duration: 60,
  live: false,
  paused: false,
  ended: false,
  seeking: false,
  readyState: 4,
  width: 640,
  height: 360,
  boxWidth: 1920,
  boxHeight: 1080,
  rate: 1,
  bufferAhead: 8,
  droppedFrames: 3,
  totalFrames: 300,
  stalls: 0,
  stallMs: 0,
  stalled: false,
  mse: true,
  error: null,
};

describe('page video', () => {
  it('names the state, worst first', () => {
    expect(pageVideoState(null)).toBe('none');
    expect(pageVideoState({ ...video, count: 0 })).toBe('none');
    expect(pageVideoState({ ...video, error: 3, stalled: true })).toBe('error');
    expect(pageVideoState({ ...video, stalled: true })).toBe('stalled');
    expect(pageVideoState({ ...video, paused: true })).toBe('paused');
    expect(pageVideoState({ ...video, readyState: 2 })).toBe('loading');
    expect(pageVideoState(video)).toBe('playing');
  });

  it('reads dropped frames and how much the picture is scaled up', () => {
    expect(droppedShare(video)).toBeCloseTo(0.01);
    expect(droppedShare({ ...video, totalFrames: 0 })).toBeNull();
    expect(upscale(video)).toBe(3);
    // A 4:3 picture in a 16:9 box is fitted by its height.
    expect(upscale({ ...video, width: 480, height: 360 })).toBe(3);
    expect(upscale({ ...video, width: 0 })).toBeNull();
  });
});

describe('page video script', () => {
  it('is a valid expression', async () => {
    const { PAGE_VIDEO_EXPR } = await import('../src/devtools/page-video');
    expect(() => new Function(`return ${PAGE_VIDEO_EXPR}`)).not.toThrow();
  });
});
