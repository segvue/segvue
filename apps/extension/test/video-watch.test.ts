import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RawEvent } from '@segvue/core';
import { VideoWatch } from '../src/lib/video-watch';
import { asVideo, FakeVideo } from './fake-video';

let t = 0;
const now = () => t;

beforeEach(() => {
  vi.useFakeTimers();
  t = 0;
});
afterEach(() => vi.useRealTimers());

function watch(v: FakeVideo, join = false) {
  const events: RawEvent[] = [];
  const w = new VideoWatch(asVideo(v), { now, emit: (e) => events.push(e), join });
  w.start();
  return { w, events, types: () => events.filter((e) => e.type !== 'sample').map((e) => e.type) };
}

describe('VideoWatch', () => {
  it('reads a start from the play request to the first frame', () => {
    const v = new FakeVideo();
    const { types } = watch(v);
    t = 100;
    v.paused = false;
    v.fire('play');
    t = 700;
    v.fire('playing');
    expect(types()).toEqual(['playRequest', 'startup']);
  });

  it('counts a waiting spell after the start as a stall, and a seek as no stall', () => {
    const v = new FakeVideo();
    const { events, types } = watch(v);
    v.play();
    t = 1000;
    v.fire('waiting');
    t = 2500;
    v.fire('playing');
    v.seeking = true;
    v.fire('seeking');
    v.fire('waiting');
    t = 3000;
    v.seeking = false;
    v.fire('seeked');
    expect(types()).toEqual(['playRequest', 'startup', 'stallStart', 'stallEnd', 'seek']);
    expect(events.find((e) => e.type === 'seek')).toMatchObject({ durationMs: 500 });
  });

  it('finds a stall the element never reports: the playhead stands still while it should play', () => {
    const v = new FakeVideo();
    const { types } = watch(v);
    v.play();
    for (const step of [500, 1000, 1500, 2000]) {
      t = step;
      vi.advanceTimersByTime(500);
    }
    expect(types()).toContain('stallStart');
    v.currentTime = 1;
    t = 2500;
    vi.advanceTimersByTime(500);
    expect(types().at(-1)).toBe('stallEnd');
  });

  it('joins a video already playing: started, no start-up time, and a resume is not the start', () => {
    const v = new FakeVideo();
    v.play();
    v.currentTime = 42;
    const { types } = watch(v, true);
    v.paused = true;
    v.fire('pause');
    v.paused = false;
    v.fire('play');
    v.fire('playing');
    expect(types()).toEqual(['startup']);
  });

  it('takes samples with the element figures and stops cleanly', () => {
    const v = new FakeVideo();
    v.videoWidth = 1280;
    v.videoHeight = 720;
    v.bufferEnd = 8;
    v.total = 100;
    v.dropped = 3;
    const { w, events } = watch(v);
    vi.advanceTimersByTime(500);
    expect(events.find((e) => e.type === 'sample')).toMatchObject({ bufferAhead: 8, width: 1280, height: 720, droppedFrames: 3, totalFrames: 100, levelBitrate: null });
    w.stop();
    const n = events.length;
    vi.advanceTimersByTime(2000);
    v.fire('waiting');
    expect(events.length).toBe(n);
  });
});
