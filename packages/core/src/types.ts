/**
 * Raw events collected on the UI thread and sent to the core worker.
 *
 * All `t` values are milliseconds since the session started, measured on the
 * UI thread (worker and page clocks can have different origins).
 * The core never returns human-readable text: only codes and numbers,
 * so the UI can translate them.
 */

export type StreamProtocol = 'hls' | 'dash';

export type MediaKind = 'video' | 'audio' | 'main' | 'subtitle' | 'unknown';

export interface Rendition {
  /** Index in the player's own level / representation list. */
  index: number;
  kind: MediaKind;
  bitrate: number;
  width?: number;
  height?: number;
  codecs?: string;
  frameRate?: number;
}

export interface SessionEvent {
  type: 'session';
  t: number;
  url: string;
  protocol: StreamProtocol;
  engine: string;
}

export interface LadderEvent {
  type: 'ladder';
  t: number;
  renditions: Rendition[];
}

export interface SegmentEvent {
  type: 'segment';
  /** Same as tEnd. */
  t: number;
  kind: MediaKind;
  level: number | null;
  /** Media duration of the segment in seconds; null for init segments. */
  duration: number | null;
  bytes: number;
  tRequest: number;
  tFirstByte: number;
  tEnd: number;
  /** Player bandwidth estimate (bits per second) right after this load. */
  bwEstimate?: number | null;
}

export interface LevelSwitchEvent {
  type: 'levelSwitch';
  t: number;
  kind: MediaKind;
  to: number;
}

export interface StartupEvent {
  type: 'startup';
  t: number;
}

export interface StallStartEvent {
  type: 'stallStart';
  t: number;
  position: number;
}

export interface StallEndEvent {
  type: 'stallEnd';
  t: number;
  position: number;
}

export interface ErrorEvent {
  type: 'error';
  t: number;
  fatal: boolean;
  /** Player-specific error category, e.g. hls.js `networkError`. */
  category: string;
  /** Player-specific detail code, e.g. hls.js `fragLoadError`. */
  code: string;
  /** URL of the failed request, when the player reports one. */
  url?: string;
}

export interface SampleEvent {
  type: 'sample';
  t: number;
  position: number;
  /** Seconds of media buffered ahead of the playhead. */
  bufferAhead: number;
  playing: boolean;
  /** Bitrate of the rendition currently playing (bits per second). */
  levelBitrate: number | null;
  /** Player bandwidth estimate (bits per second). */
  bwEstimate: number | null;
}

export type RawEvent =
  | SessionEvent
  | LadderEvent
  | SegmentEvent
  | LevelSwitchEvent
  | StartupEvent
  | StallStartEvent
  | StallEndEvent
  | ErrorEvent
  | SampleEvent;

export interface SegmentPoint {
  t: number;
  kind: MediaKind;
  level: number | null;
  bytes: number;
  ttfbMs: number;
  downloadMs: number;
  throughputBps: number | null;
  /** Segment duration ÷ download time. Below 1 means downloads are slower than playback. */
  headroom: number | null;
  bwEstimate: number | null;
}

export interface SamplePoint {
  t: number;
  bufferAhead: number;
  levelBitrate: number | null;
  bwEstimate: number | null;
}

export type LogBody =
  | { kind: 'switch'; t: number; mediaKind: MediaKind; from: number | null; to: number; bitrate: number | null }
  | { kind: 'stall'; t: number; position: number; durationMs: number | null }
  | { kind: 'error'; t: number; fatal: boolean; category: string; code: string; url?: string }
  | { kind: 'lowHeadroom'; t: number; level: number | null; headroom: number };

/** A log entry with an id that stays the same for the whole session, for list keys. */
export type LogEntry = LogBody & { id: number };

export interface Summary {
  segmentCount: number;
  totalBytes: number;
  /** Average throughput over media segments (bits per second). */
  avgThroughputBps: number | null;
  medianTtfbMs: number | null;
  p95DownloadMs: number | null;
  minHeadroom: number | null;
  startupMs: number | null;
  stallCount: number;
  totalStallMs: number;
  switchCount: number;
  errorCount: number;
  fatalErrorCount: number;
}

export interface Snapshot {
  session: SessionEvent | null;
  ladder: Rendition[];
  /** Currently playing rendition index per media kind. */
  currentLevel: Partial<Record<MediaKind, number>>;
  segments: SegmentPoint[];
  samples: SamplePoint[];
  log: LogEntry[];
  summary: Summary;
  stalled: boolean;
  /**
   * Change counters per part. The UI can skip work for parts whose counter
   * did not change since the last snapshot.
   */
  versions: SnapshotVersions;
}

export interface SnapshotVersions {
  ladder: number;
  segments: number;
  samples: number;
  log: number;
}
