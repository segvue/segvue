import { RingBuffer } from '../ring';
import { slope } from '../trend';
import type { LatencyBasis, RawEvent, SamplePoint, Summary } from '../types';
import type { MetricContext } from './context';
import type { QualityCollector } from './quality';

/** Windows for trends, milliseconds. */
const DROP_WINDOW_MS = 10_000;
const BUFFER_WINDOW_MS = 20_000;
const LATENCY_WINDOW_MS = 60_000;
/** The buffer counts as falling below this slope (seconds per second). */
const FALLING_TREND = -0.25;

type SampleFigures = Pick<
  Summary,
  | 'droppedFrames'
  | 'totalFrames'
  | 'recentDropRate'
  | 'live'
  | 'liveLatency'
  | 'targetLatency'
  | 'latencyBasis'
  | 'clockLatency'
  | 'streamStartBehind'
  | 'latencyTrend'
  | 'playbackRate'
  | 'bufferAhead'
  | 'bufferTrend'
  | 'bufferedToEnd'
  | 'videoWidth'
  | 'videoHeight'
>;

/** Periodic playback samples: buffer, latency, frames, and the trends drawn from them. */
export class SampleCollector {
  readonly points: RingBuffer<SamplePoint>;
  last: SamplePoint | null = null;
  private live: boolean | null = null;
  private targetLatency: number | null = null;
  private latencyBasis: LatencyBasis | null = null;
  private clockLatency: number | null = null;
  private streamStartBehind: number | null = null;
  private playbackRate: number | null = null;
  private size: { width: number; height: number } | null = null;
  private bufferFalling = false;
  private bufferedToEnd = false;

  constructor(
    private readonly ctx: MetricContext,
    private readonly quality: QualityCollector,
  ) {
    this.points = new RingBuffer(ctx.opts.maxPoints);
  }

  add(e: Extract<RawEvent, { type: 'sample' }>): void {
    const prev = this.last;
    if (prev && prev.playing) this.quality.played(Math.max(0, e.t - prev.t), prev.levelBitrate);
    const point: SamplePoint = {
      t: e.t,
      bufferAhead: Math.max(0, e.bufferAhead),
      levelBitrate: e.levelBitrate,
      bwEstimate: e.bwEstimate,
      playing: e.playing,
      liveLatency: e.liveLatency ?? null,
      droppedFrames: e.droppedFrames ?? null,
      totalFrames: e.totalFrames ?? null,
    };
    this.points.push(point);
    this.last = point;
    if (e.live !== undefined) this.live = e.live;
    if (e.targetLatency !== undefined) this.targetLatency = e.targetLatency;
    if (e.latencyBasis !== undefined) this.latencyBasis = e.latencyBasis;
    if (e.clockLatency !== undefined) this.clockLatency = e.clockLatency;
    if (e.streamStartBehind !== undefined) this.streamStartBehind = e.streamStartBehind;
    if (e.playbackRate !== undefined) this.playbackRate = e.playbackRate;
    if (e.width && e.height) this.size = { width: e.width, height: e.height };
    this.bufferedToEnd = e.bufferedToEnd === true;
    this.ctx.changed('samples');

    // A buffer that keeps falling while low is logged once until it recovers.
    const low = this.ctx.opts.lowBufferSeconds;
    const trend = this.bufferTrend();
    // With the rest of the stream loaded the buffer can only drain: that is the end, not a problem.
    const falling = e.playing && !this.bufferedToEnd && trend !== null && trend < FALLING_TREND && point.bufferAhead < low;
    if (falling && !this.bufferFalling) this.ctx.log({ kind: 'bufferFalling', t: e.t, bufferAhead: point.bufferAhead, trend });
    this.bufferFalling = falling || (this.bufferFalling && (trend ?? 0) < 0 && point.bufferAhead < low);
  }

  /** Samples within the last `windowMs`, oldest first. */
  private recent(windowMs: number): SamplePoint[] {
    const out: SamplePoint[] = [];
    const from = this.ctx.now() - windowMs;
    for (let i = this.points.length - 1; i >= 0; i -= 1) {
      const s = this.points.at(i) as SamplePoint;
      if (s.t < from) break;
      out.push(s);
    }
    return out.reverse();
  }

  private bufferTrend(): number | null {
    const recent = this.recent(BUFFER_WINDOW_MS).filter((s) => s.playing);
    return slope(recent.map((s) => s.t / 1000), recent.map((s) => s.bufferAhead), 5);
  }

  private latencyTrend(): number | null {
    const recent = this.recent(LATENCY_WINDOW_MS).filter((s) => s.liveLatency !== null);
    const perSecond = slope(recent.map((s) => s.t / 1000), recent.map((s) => s.liveLatency as number), 5);
    return perSecond === null ? null : perSecond * 60;
  }

  private recentDropRate(): number | null {
    const recent = this.recent(DROP_WINDOW_MS).filter((s) => s.totalFrames !== null && s.droppedFrames !== null);
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (!first || !last || first === last) return null;
    const frames = (last.totalFrames as number) - (first.totalFrames as number);
    if (frames <= 0) return null;
    return Math.max(0, (last.droppedFrames as number) - (first.droppedFrames as number)) / frames;
  }

  figures(): SampleFigures {
    const last = this.last;
    return {
      droppedFrames: last?.droppedFrames ?? null,
      totalFrames: last?.totalFrames ?? null,
      recentDropRate: this.recentDropRate(),
      live: this.live,
      liveLatency: last?.liveLatency ?? null,
      targetLatency: this.targetLatency,
      latencyBasis: this.latencyBasis,
      clockLatency: this.clockLatency,
      streamStartBehind: this.streamStartBehind,
      latencyTrend: this.latencyTrend(),
      playbackRate: this.playbackRate,
      bufferAhead: last?.bufferAhead ?? null,
      bufferTrend: this.bufferTrend(),
      bufferedToEnd: this.bufferedToEnd,
      videoWidth: this.size?.width ?? null,
      videoHeight: this.size?.height ?? null,
    };
  }
}
