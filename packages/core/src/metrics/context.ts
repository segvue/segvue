import type { LogBody, SnapshotVersions } from '../types';

export interface AggregatorOptions {
  /** Max points kept per time series. Oldest points are dropped first. */
  maxPoints?: number;
  /** Max log entries kept. */
  maxLog?: number;
  /** Segments with headroom below this are counted as slow. */
  lowHeadroomThreshold?: number;
  /** A slow segment is logged only while the buffer holds less than this many seconds. */
  lowBufferSeconds?: number;
  /** Media segments kept for percentiles (the most recent ones). */
  maxStats?: number;
  /** Segment requests kept for the timeline, and stalls. */
  maxTimeline?: number;
  /** Reuse the parse of an MPD that comes back unchanged; every receipt is still observed. */
  reuseMpdParse?: boolean;
}

export const DEFAULT_OPTIONS: Required<AggregatorOptions> = {
  maxPoints: 3000,
  maxLog: 500,
  lowHeadroomThreshold: 1,
  lowBufferSeconds: 10,
  maxStats: 5000,
  maxTimeline: 3000,
  reuseMpdParse: true,
};

/** What every collector may use: options, the clock, the log and the change counters. */
export interface MetricContext {
  readonly opts: Required<AggregatorOptions>;
  /** Latest event time: "now" for things still in progress. */
  now(): number;
  log(body: LogBody): void;
  changed(part: keyof SnapshotVersions): void;
}
