import { RollingValues } from '../stats';
import { BusyTime } from '../trend';

/** One timed segment download, as either side measures it. */
export interface TimedSegment {
  /** When bytes started to be requested on the network, milliseconds on any clock. */
  startMs: number;
  ttfbMs: number;
  downloadMs: number;
  bytes: number;
  /** Media duration in seconds, when known. */
  duration: number | null;
  /** Time spent in the browser's own queue before sending, when known. */
  queuedMs?: number;
  /** False when the size isn't known (no Content-Length): the segment counts for timing and headroom, not throughput. */
  bytesKnown?: boolean;
}

export interface SegmentFigures {
  avgThroughputBps: number | null;
  medianTtfbMs: number | null;
  p95TtfbMs: number | null;
  p95DownloadMs: number | null;
  minHeadroom: number | null;
  p10Headroom: number | null;
  slowShare: number | null;
  slowCount: number;
  medianQueuedMs: number | null;
}

/**
 * Download figures shared by the player page and the DevTools panel, so both
 * compute throughput, first byte and headroom the same way. Callers decide
 * which downloads count (media only, no cache hits, no failures).
 */
export class SegmentStats {
  private readonly ttfbs: RollingValues;
  private readonly downloads: RollingValues;
  private readonly headrooms: RollingValues;
  private readonly queued: RollingValues;
  private readonly busy = new BusyTime();
  private bits = 0;
  private minHeadroom: number | null = null;
  private withHeadroom = 0;
  private slowCount = 0;

  constructor(
    maxStats = 5000,
    /** Headroom below this counts as slow. */
    private readonly slowBelow = 1,
  ) {
    this.ttfbs = new RollingValues(maxStats);
    this.downloads = new RollingValues(maxStats);
    this.headrooms = new RollingValues(maxStats);
    this.queued = new RollingValues(maxStats);
  }

  /** Adds a download; returns its headroom, or null when the duration or time is unknown. */
  add(s: TimedSegment): number | null {
    this.ttfbs.push(s.ttfbMs);
    this.downloads.push(s.downloadMs);
    if (s.queuedMs !== undefined) this.queued.push(s.queuedMs);
    if (s.downloadMs <= 0) return null;
    if (s.bytesKnown !== false) {
      this.bits += s.bytes * 8;
      this.busy.add(s.startMs, s.startMs + s.downloadMs);
    }
    if (s.duration === null || s.duration <= 0) return null;
    const headroom = (s.duration * 1000) / s.downloadMs;
    this.headrooms.push(headroom);
    this.withHeadroom += 1;
    this.minHeadroom = this.minHeadroom === null ? headroom : Math.min(this.minHeadroom, headroom);
    if (headroom < this.slowBelow) this.slowCount += 1;
    return headroom;
  }

  figures(): SegmentFigures {
    return {
      avgThroughputBps: this.busy.ms > 0 ? (this.bits * 1000) / this.busy.ms : null,
      medianTtfbMs: this.ttfbs.percentile(50),
      p95TtfbMs: this.ttfbs.percentile(95),
      p95DownloadMs: this.downloads.percentile(95),
      minHeadroom: this.minHeadroom,
      p10Headroom: this.headrooms.percentile(10),
      slowShare: this.withHeadroom > 0 ? this.slowCount / this.withHeadroom : null,
      slowCount: this.slowCount,
      medianQueuedMs: this.queued.percentile(50),
    };
  }
}
