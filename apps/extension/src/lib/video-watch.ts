import type { RawEvent, SampleEvent } from '@segvue/core';

const SAMPLE_MS = 500;
/** The playhead standing still this long while it should play counts as a stall. */
const STALL_AFTER_MS = 1000;

/** Seconds of media buffered from the playhead on. */
export function bufferAhead(video: HTMLMediaElement): number {
  const pos = video.currentTime;
  const ranges = video.buffered;
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges.start(i) <= pos + 0.1 && pos <= ranges.end(i)) return ranges.end(i) - pos;
  }
  return 0;
}

/** What a sample adds to the element's own fields, such as the engine's bitrate; null skips the sample. */
export type SampleExtra = () => Partial<Omit<SampleEvent, 'type' | 't'>> | null;

export interface VideoWatchOptions {
  now(): number;
  emit(event: RawEvent): void;
  extra?: SampleExtra;
  /**
   * The video may already have played before watching began (a site's own
   * player). Then the start isn't measured: it counts as started, with no
   * start-up time, and a later resume isn't taken for the start.
   */
  join?: boolean;
}

/**
 * Turns a <video> element's own events into the core's raw events: play
 * request, first frame, stalls (with the ones the element doesn't report),
 * seeks and a sample every half second. Used by the SegVue player and by the
 * watch on a site's page, so both read playback the same way.
 */
export class VideoWatch {
  private started = false;
  private stalled = false;
  private playRequested = false;
  private seekStartT: number | null = null;
  /** Last time the playhead moved, for stalls the video element doesn't report. */
  private lastPosition = -1;
  private lastMoveT = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listeners: Array<[string, EventListener]> = [];

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly opts: VideoWatchOptions,
  ) {}

  get isStalled(): boolean {
    return this.stalled;
  }

  start(): void {
    const v = this.video;
    if (this.opts.join && (v.currentTime > 0 || v.played.length > 0)) {
      // Already under way: the start happened before we looked.
      this.playRequested = true;
      this.started = true;
      this.lastMoveT = this.opts.now();
      this.emit({ type: 'startup', t: this.opts.now(), joined: true });
    }
    // Startup counts from the first play request (autoplay or the user), not from loading the page.
    this.listen('play', () => {
      // Resuming after a pause: the playhead gets a second from now, not from before the pause.
      this.lastMoveT = this.opts.now();
      if (this.playRequested) return;
      this.playRequested = true;
      this.emit({ type: 'playRequest', t: this.opts.now() });
    });
    this.listen('playing', () => {
      // Playback (re)starts now; the playhead gets a second to move before it counts as stuck.
      this.lastMoveT = this.opts.now();
      if (!this.started) {
        this.started = true;
        this.emit({ type: 'startup', t: this.opts.now() });
      }
      this.endStall();
    });
    this.listen('waiting', () => {
      if (!this.started || this.stalled || v.seeking) return;
      this.stalled = true;
      this.emit({ type: 'stallStart', t: this.opts.now(), position: v.currentTime });
    });
    // A viewer's pause or the end of the stream closes a stall in progress: waiting after that is not a stall.
    this.listen('pause', () => this.endStall());
    this.listen('ended', () => this.endStall());
    // A seek replaces any stall in progress; seek buffering is not a stall, it's counted as seek wait.
    this.listen('seeking', () => {
      this.seekStartT ??= this.opts.now();
      this.endStall();
    });
    this.listen('seeked', () => {
      if (this.seekStartT === null) return;
      const t = this.opts.now();
      this.emit({ type: 'seek', t, durationMs: t - this.seekStartT });
      this.seekStartT = null;
      this.lastMoveT = t;
    });
    this.timer = setInterval(() => this.sample(), SAMPLE_MS);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const [type, fn] of this.listeners) this.video.removeEventListener(type, fn);
    this.listeners.length = 0;
  }

  private listen(type: string, fn: EventListener): void {
    this.video.addEventListener(type, fn);
    this.listeners.push([type, fn]);
  }

  private emit(event: RawEvent): void {
    this.opts.emit(event);
  }

  private endStall(): void {
    if (!this.stalled) return;
    this.stalled = false;
    this.emit({ type: 'stallEnd', t: this.opts.now(), position: this.video.currentTime });
  }

  /** Takes one sample now; the timer calls it every half second. */
  sample(): void {
    const extra = this.opts.extra ? this.opts.extra() : {};
    if (extra === null) return;
    const t = this.opts.now();
    const v = this.video;
    this.checkProgress(t);
    const quality = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
    const ahead = bufferAhead(v);
    this.emit({
      type: 'sample',
      t,
      position: v.currentTime,
      bufferAhead: ahead,
      bufferedToEnd: Number.isFinite(v.duration) && v.duration > 0 && v.currentTime + ahead >= v.duration - 0.5,
      playing: !v.paused && !this.stalled,
      levelBitrate: null,
      bwEstimate: null,
      droppedFrames: quality?.droppedVideoFrames,
      totalFrames: quality?.totalVideoFrames,
      playbackRate: v.playbackRate,
      width: v.videoWidth || undefined,
      height: v.videoHeight || undefined,
      ...extra,
    });
  }

  /**
   * The video element doesn't always fire 'waiting' when playback stops (a gap
   * in the buffer, a stuck decoder). If the playhead hasn't moved for a second
   * while it should be playing, count it as a stall until it moves again.
   */
  private checkProgress(t: number): void {
    const v = this.video;
    const position = v.currentTime;
    if (position !== this.lastPosition) {
      this.lastPosition = position;
      this.lastMoveT = t;
      if (this.stalled) {
        this.stalled = false;
        this.emit({ type: 'stallEnd', t, position });
      }
      return;
    }
    const shouldPlay = this.started && !v.paused && !v.ended && !v.seeking;
    if (shouldPlay && !this.stalled && t - this.lastMoveT >= STALL_AFTER_MS) {
      this.stalled = true;
      this.emit({ type: 'stallStart', t: this.lastMoveT, position });
    }
  }
}
