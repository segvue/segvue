/**
 * Raw events collected on the UI thread and sent to the core worker.
 *
 * All `t` values are milliseconds since the session started, measured on the
 * UI thread (worker and page clocks can have different origins).
 * The core never returns human-readable text: only codes and numbers,
 * so the UI can translate them.
 */

export type StreamProtocol = 'hls' | 'dash';

export type LatencyBasis = 'edge' | 'clock';

export type MediaKind = 'video' | 'audio' | 'main' | 'subtitle' | 'unknown';

export interface Rendition {
  /** Index in the player's own level / representation list. */
  index: number;
  kind: MediaKind;
  /** Declared bitrate: HLS BANDWIDTH (a peak) or DASH @bandwidth, bits per second. */
  bitrate: number;
  /** Declared average bitrate (HLS AVERAGE-BANDWIDTH), when the manifest gives one. */
  averageBitrate?: number;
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
  /** Wall-clock time (ms since 1970) of t = 0, when the host knows it: where the observation's window begins. */
  wallStart?: number;
}

/**
 * The window a reading covers: from the earliest start of anything observed to the latest end, measured by the session
 * itself from the data it took in (never by the clock of whoever shows it, nor by the order things arrived in), so it
 * stops growing once nothing more comes in and is the same however requests made side by side finish.
 */
export interface Observed {
  /** Wall-clock time (ms since 1970) the observation began; null when the host gave none. */
  startedAt: number | null;
  /** From the earliest start to the latest end observed. */
  spanMs: number;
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
  /**
   * A Low-Latency HLS part. Parts are often asked for before they exist (preload
   * hints), so their download time includes waiting for the encoder: they are
   * counted, but left out of the throughput and headroom figures.
   */
  part?: boolean;
  /**
   * A low-latency DASH segment asked for while the packager was still making
   * it (chunked transfer): like an LL-HLS part, its download time includes
   * waiting for the encoder, so it counts as a segment but is left out of the
   * throughput and headroom figures.
   */
  chunked?: boolean;
  /** Where the segment sits on the media timeline, in seconds, and its sequence number, for the timeline. */
  start?: number | null;
  sn?: number | null;
  url?: string;
}

export interface LevelSwitchEvent {
  type: 'levelSwitch';
  t: number;
  kind: MediaKind;
  to: number;
  /** True when the user locked this rendition, not the player's adaptive logic. */
  manual?: boolean;
}

/** First frame after a play request. */
export interface StartupEvent {
  type: 'startup';
  t: number;
  /**
   * Watching began after the video had started (a site's player watched from
   * its page): it plays, but how long the start took isn't known.
   */
  joined?: boolean;
}

/** Playback was asked for: autoplay or the user pressing play. Startup time counts from the first one. */
export interface PlayRequestEvent {
  type: 'playRequest';
  t: number;
}

/** A segment download that never finished: the player gave it up or it failed. */
export interface SegmentAbandonedEvent {
  type: 'segmentAbandoned';
  t: number;
  kind: MediaKind;
  level: number | null;
  /** Bytes received before it stopped. */
  bytes: number;
  tRequest: number;
  tEnd: number;
  reason: 'aborted' | 'failed';
  /** Media timeline position (seconds), length, sequence number and address of the segment, when the player gives them. */
  start?: number | null;
  duration?: number | null;
  sn?: number | null;
  url?: string;
  /** HTTP status of a failed request, when there was a response. */
  status?: number;
  /** A Low-Latency HLS part, which shares its segment's number. */
  part?: boolean;
}

/** A seek finished; `durationMs` is from seeking to the new position being ready. */
export interface SeekEvent {
  type: 'seek';
  t: number;
  durationMs: number;
}

/** A media playlist (HLS) was loaded or reloaded. */
export interface PlaylistEvent {
  type: 'playlist';
  t: number;
  live: boolean;
  /** Seconds; live playlists should reload about this often. */
  targetDuration: number | null;
  /** Rendition (or track) the playlist belongs to, so reloads of different playlists aren't compared. */
  key: string;
  /** Media sequence of the first and the newest segment listed, for live change tracking. */
  firstSequence?: number | null;
  lastSequence?: number | null;
  /** Low-Latency HLS: EXT-X-PART-INF PART-TARGET in seconds, and whether the player runs in low-latency mode. */
  partTarget?: number | null;
  lowLatencyMode?: boolean;
  /** When the request for this playlist went out, for the start-up waterfall. */
  tRequest?: number;
}

/** The manifest (HLS master playlist or DASH MPD) arrived; `tRequest` is when it was asked for. */
export interface ManifestEvent {
  type: 'manifest';
  t: number;
  tRequest: number;
}

/** A DASH MPD the player loaded, first or on a live refresh, for live change tracking in the worker. */
export interface MpdEvent {
  type: 'mpd';
  t: number;
  url: string;
  text: string;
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
  /** HTTP status of the failed request, when there was a response. */
  status?: number;
}

/**
 * DRM steps the player reports: the key system it picked, each license
 * request with its time, a failed license request, and key statuses that
 * stop playback (output-restricted for HDCP, expired, internal-error).
 */
export type DrmEvent =
  | { type: 'drm'; t: number; phase: 'keySystem'; system: string }
  | { type: 'drm'; t: number; phase: 'license'; durationMs: number }
  | { type: 'drm'; t: number; phase: 'licenseFailed'; status: number }
  | { type: 'drm'; t: number; phase: 'keyStatus'; status: string }
  /** HLS AES-128 key files (no DRM): a key downloaded, or failed to. */
  | { type: 'drm'; t: number; phase: 'keyFile'; durationMs: number; url: string }
  | { type: 'drm'; t: number; phase: 'keyFileFailed'; status: number; url: string };

export interface SampleEvent {
  type: 'sample';
  t: number;
  position: number;
  /** Seconds of media buffered ahead of the playhead. */
  bufferAhead: number;
  /** The buffer reaches the end of a stream with a known duration: nothing is left to load. */
  bufferedToEnd?: boolean;
  playing: boolean;
  /** Bitrate of the rendition currently playing (bits per second). */
  levelBitrate: number | null;
  /** Player bandwidth estimate (bits per second). */
  bwEstimate: number | null;
  /** Frame counters of the video element since the session started. */
  droppedFrames?: number;
  totalFrames?: number;
  /** Live streams: the player's latency and its target, both measured as `latencyBasis` says. */
  liveLatency?: number | null;
  targetLatency?: number | null;
  /**
   * What the player's latency is measured from: 'edge' is the distance to the
   * newest segment in the playlist (hls.js), 'clock' is wall-clock time minus
   * the media time being shown (dash.js with the MPD's availability times).
   */
  latencyBasis?: LatencyBasis;
  /** HLS with EXT-X-PROGRAM-DATE-TIME: this computer's clock minus the date of the frame on screen, in seconds. */
  clockLatency?: number | null;
  /**
   * Live HLS with EXT-X-START: how far behind the live edge, in seconds, the
   * playlist's own start position puts a player (a positive TIME-OFFSET counts
   * from the start of the window). Null when the playlist sets none.
   */
  streamStartBehind?: number | null;
  /** True for live streams, false for VOD, null while unknown. */
  live?: boolean | null;
  playbackRate?: number;
  /** Size of the video as decoded, in pixels. */
  width?: number;
  height?: number;
}

/** Audio and subtitle tracks the player offers (not the video quality ladder). */
export type TrackKind = 'audio' | 'subtitle';

/** A track as the player lists it, for the track menu. */
export interface PlayerTrack {
  /** The player's own index or id for the track. */
  id: number;
  kind: TrackKind;
  label: string;
  language: string | null;
  /** Closed captions carried inside the video (CEA-608/708), not a subtitle playlist. */
  captions?: boolean;
}

/**
 * Track list and switches the player reports. A switch is timed from the
 * request (switching) to the player loading the new track (switched); the
 * first switched of each kind is the start-up pick, not a switch, unless the
 * viewer asked for it (requested), as when they pick a track during start-up.
 */
export type TrackEvent =
  | { type: 'track'; t: number; phase: 'list'; kind: TrackKind; count: number }
  | { type: 'track'; t: number; phase: 'switching'; kind: TrackKind; label: string | null; requested?: boolean }
  | { type: 'track'; t: number; phase: 'switched'; kind: TrackKind; label: string | null }
  | { type: 'track'; t: number; phase: 'failed'; kind: TrackKind; label: string | null; detail: string };

/** An ad break the player saw in the stream: start and length in media seconds, when known. */
export interface AdBreakEvent {
  type: 'adBreak';
  t: number;
  id: string;
  start: number | null;
  duration: number | null;
  /** `period`: a DASH period began. Not an ad break by itself, but splices often sit there, so stalls at it are flagged the same way. */
  source: 'daterange' | 'cue' | 'event' | 'period';
}

export type RawEvent =
  | SessionEvent
  | LadderEvent
  | SegmentEvent
  | LevelSwitchEvent
  | StartupEvent
  | PlayRequestEvent
  | SegmentAbandonedEvent
  | SeekEvent
  | PlaylistEvent
  | ManifestEvent
  | MpdEvent
  | StallStartEvent
  | StallEndEvent
  | ErrorEvent
  | DrmEvent
  | TrackEvent
  | AdBreakEvent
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
  /** Actual bitrate of the segment: bytes × 8 ÷ media duration. */
  bitrateBps: number | null;
}

export interface SamplePoint {
  t: number;
  bufferAhead: number;
  levelBitrate: number | null;
  bwEstimate: number | null;
  playing: boolean;
  liveLatency: number | null;
  droppedFrames: number | null;
  totalFrames: number | null;
}

export type LogBody =
  | { kind: 'switch'; t: number; mediaKind: MediaKind; from: number | null; to: number; bitrate: number | null; manual: boolean; direction: 'up' | 'down' | null }
  | { kind: 'stall'; t: number; position: number; durationMs: number | null }
  | { kind: 'error'; t: number; fatal: boolean; category: string; code: string; url?: string; status?: number; stallRelated: boolean }
  | { kind: 'lowHeadroom'; t: number; level: number | null; headroom: number; bufferAhead: number | null }
  | { kind: 'abandoned'; t: number; mediaKind: MediaKind; level: number | null; reason: 'aborted' | 'failed'; bytes: number; durationMs: number }
  | { kind: 'seek'; t: number; durationMs: number }
  | { kind: 'bufferFalling'; t: number; bufferAhead: number; trend: number }
  | { kind: 'playlistLate'; t: number; gapMs: number; targetMs: number }
  | { kind: 'playlistStalled'; t: number; stalledMs: number; sequence: number }
  | { kind: 'playlistSkipped'; t: number; from: number; to: number; count: number }
  | { kind: 'playlistReset'; t: number; from: number; to: number }
  | { kind: 'license'; t: number; durationMs: number; system: string | null }
  | { kind: 'licenseFailed'; t: number; status: number; system: string | null }
  | { kind: 'keyStatus'; t: number; status: string }
  | { kind: 'keyFile'; t: number; durationMs: number; index: number }
  | { kind: 'keyFileFailed'; t: number; status: number }
  | { kind: 'authRefused'; t: number; status: number; url?: string }
  | { kind: 'trackSwitch'; t: number; trackKind: TrackKind; label: string | null; durationMs: number | null }
  | { kind: 'trackFailed'; t: number; trackKind: TrackKind; label: string | null; detail: string }
  | { kind: 'adBreak'; t: number; start: number | null; duration: number | null; source: Exclude<AdBreakEvent['source'], 'period'> }
  | { kind: 'periodChange'; t: number; start: number | null };

/** A log entry with an id that stays the same for the whole session, for list keys. */
export type LogEntry = LogBody & { id: number };

/** Time spent playing one rendition. */
export interface RenditionTime {
  kind: MediaKind;
  index: number;
  ms: number;
}

export type StartupState = 'waiting' | 'loading' | 'started' | 'failed';

export interface FatalError {
  t: number;
  category: string;
  code: string;
  url: string | null;
  /** HTTP status of the failed request; null when there was no response (network, CORS, blocked). */
  status: number | null;
}

export interface Summary {
  segmentCount: number;
  totalBytes: number;
  /**
   * Download throughput of media segments, bits per second: bytes over the
   * time any download was in progress (overlapping downloads count once),
   * first byte wait included.
   */
  avgThroughputBps: number | null;
  medianTtfbMs: number | null;
  p95TtfbMs: number | null;
  p95DownloadMs: number | null;
  /** Worst single segment. */
  minHeadroom: number | null;
  /** 10th percentile: nine in ten segments were at least this fast. */
  p10Headroom: number | null;
  /** Share of media segments with headroom below 1, 0 to 1. */
  slowShare: number | null;
  slowCount: number;
  /** From the first play request to the first frame. */
  startupMs: number | null;
  /**
   * From loading the address to the first frame. With the stream loaded before
   * Play, startup can read near 0 while this shows what loading took.
   */
  firstFrameMs: number | null;
  /** The first error that stopped playback, with the HTTP status when the server answered. */
  fatalError: FatalError | null;
  startupState: StartupState;
  stallCount: number;
  /** Includes a stall still in progress. */
  totalStallMs: number;
  /** Length of the stall in progress, 0 when playing. */
  currentStallMs: number;
  seekCount: number;
  totalSeekMs: number;
  /** Quality changes made by the player's adaptive logic. */
  switchCount: number;
  /** Of those, changes to a lower bitrate. */
  downswitchCount: number;
  /** Changes made by locking a rendition. */
  manualSwitchCount: number;
  /** Errors other than the player's stall reports, which are counted as stalls. */
  errorCount: number;
  fatalErrorCount: number;
  /** Downloads the player gave up on or that failed; a 425 isn't one, it is counted in tooEarlyCount. */
  abandonedCount: number;
  abandonedBytes: number;
  abandonedMs: number;
  /** Segments the player gave up on after the server answered 425 (Too Early): asked ahead of the edge. */
  tooEarlyCount?: number;
  droppedFrames: number | null;
  totalFrames: number | null;
  /** Dropped share of frames over the last 10 seconds, 0 to 1. */
  recentDropRate: number | null;
  live: boolean | null;
  liveLatency: number | null;
  targetLatency: number | null;
  latencyBasis: LatencyBasis | null;
  clockLatency: number | null;
  /** Live HLS: seconds behind live that the playlist's EXT-X-START puts a player; absent or null when it sets none (and in files before 1.2.1). */
  streamStartBehind?: number | null;
  /** How the live latency moved over the last minute, seconds per minute. */
  latencyTrend: number | null;
  playbackRate: number | null;
  playlistLateCount: number;
  maxPlaylistGapMs: number | null;
  /** Holes in the media timeline between segments that follow on, past MEDIA_HOLE_S (the timeline marks the same ones); absent in files before 1.3.1. */
  mediaGapCount?: number;
  /** The largest of those holes, seconds; null with none. */
  maxMediaGapS?: number | null;
  /** Live playlists whose newest segment stopped changing for a while (see LiveTracker). */
  playlistStallCount: number;
  maxNoNewSegmentMs: number | null;
  playlistSkippedSegments: number;
  playlistResetCount: number;
  bufferAhead: number | null;
  /** How the buffer moved over the last 20 seconds while playing, seconds per second. */
  bufferTrend: number | null;
  /** The buffer reaches the end of the stream, so it can only drain from here. */
  bufferedToEnd: boolean;
  /** Average bitrate of the renditions played, weighted by time. */
  avgPlayedBitrate: number | null;
  renditionTime: RenditionTime[];
  /** Median of actual segment bitrate ÷ declared average bitrate. */
  bitrateRatio: number | null;
  /** Highest actual segment bitrate ÷ declared peak bitrate. */
  peakBitrateRatio: number | null;
  videoWidth: number | null;
  videoHeight: number | null;
  /** Low-Latency HLS parts loaded, the part target, and whether the player plays in low-latency mode. */
  partCount: number;
  /** Low-latency DASH segments downloaded while they were being made, left out of throughput and headroom. */
  chunkedCount: number;
  partTarget: number | null;
  lowLatencyMode: boolean | null;
  /** EME key system the player picked (com.widevine.alpha…); null for clear streams. */
  keySystem: string | null;
  licenseCount: number;
  /** Time of the first license request, which the start waits for. */
  licenseMs: number | null;
  maxLicenseMs: number | null;
  licenseFailCount: number;
  /** A key status that stops playback (output-restricted, expired, internal-error), the last one seen. */
  keyIssue: string | null;
  /** HLS AES-128 key files: distinct keys loaded, the first one's time, the longest, and failures. */
  keyFileCount: number;
  keyFileMs: number | null;
  maxKeyFileMs: number | null;
  keyFileFailCount: number;
  /** Requests refused with 401 or 403, and the last such status. */
  authFailCount: number;
  authFailStatus: number | null;
  /** When the stream's signed address expires (epoch ms), who signed it, and whether that time has passed. */
  tokenExpiresAt: number | null;
  tokenSource: string | null;
  tokenExpired: boolean;
  audioTrackCount: number;
  subtitleTrackCount: number;
  /** Label of the audio and subtitle track playing now; subtitles null when off. */
  audioTrack: string | null;
  subtitleTrack: string | null;
  /** Track changes after the start-up pick, and the longest of them. */
  trackSwitchCount: number;
  maxTrackSwitchMs: number | null;
  /** Audio or subtitle playlists and segments that failed to load. */
  trackFailCount: number;
  /** Subtitle segments loaded; left out of the download figures, since they're tiny text files. */
  subtitleSegmentCount: number;
  adBreakCount: number;
  /** Stalls that began within a few seconds of an ad break's start or end. */
  adBoundaryStallCount: number;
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
  timeline: number;
}

/**
 * What a player view last carried, passed back to the next view so it can
 * send only what changed: the part counters, plus where each chart series
 * stood (points added and dropped since the session began) and which
 * session it was.
 */
export interface ViewSent extends SnapshotVersions {
  epoch: number;
  samplesPushed: number;
  samplesDropped: number;
  segmentsPushed: number;
  segmentsDropped: number;
  timelinePushed: number;
  timelineDropped: number;
}

/**
 * One segment request on the media timeline: where it sits (seconds), how it
 * went and how long it took. A failed or abandoned request is an entry of its
 * own, beside the one that replaced it.
 */
export interface TimelineEntry {
  /** Milliseconds since the session started, when the request ended. */
  t: number;
  kind: MediaKind;
  level: number | null;
  /** Media timeline position and length, seconds. */
  start: number;
  duration: number;
  sn: number | null;
  url: string | null;
  bytes: number;
  ttfbMs: number | null;
  downloadMs: number;
  status: 'ok' | 'failed' | 'aborted';
  httpStatus: number | null;
  /** Seconds missing between the previous segment of the same kind and this one, when their numbers follow on and the hole is past MEDIA_HOLE_S. */
  gapBefore: number | null;
  part: boolean;
  /** Seconds of media per second of download, as the summary counts it: null for parts, segments read while being made, subtitles and failures. */
  headroom?: number | null;
}

/** A stall on the media timeline: where playback stood, when it began, and how long it lasted (null while it goes on). */
export interface TimelineStall {
  t: number;
  position: number;
  durationMs: number | null;
}

export type WaterfallStepId = 'manifest' | 'playlist' | 'audioPlaylist' | 'key' | 'license' | 'init' | 'firstVideo' | 'firstAudio' | 'playRequest' | 'firstFrame';

/**
 * One step from the start of the session to the first frame, in milliseconds
 * since the session started. A step the player gives no time for has nulls;
 * `none` marks one the stream doesn't have (no DRM, no separate audio).
 */
export interface WaterfallStep {
  id: WaterfallStepId;
  start: number | null;
  end: number | null;
  none?: boolean;
}

/**
 * Chart columns that changed since the last view: drop this many points from
 * the start, then append these. Applying every delta in order gives the same
 * columns as the whole series.
 */
export interface ColumnsDelta<C> {
  drop: number;
  add: C;
}

/** Player bitrate and buffer chart data, one array per column, ready to draw. */
export interface SampleColumns {
  /** Seconds since the session started. */
  t: number[];
  /** Live streams: seconds behind the live edge; null for VOD or when unknown. */
  latency: Array<number | null>;
  /** Bitrate of the rendition playing, Mb/s; null when unknown or not positive. */
  levelMbps: Array<number | null>;
  /** Player bandwidth estimate, Mb/s; null when unknown or not positive. */
  estimateMbps: Array<number | null>;
  /** Seconds of media buffered ahead of the playhead. */
  bufferAhead: number[];
}

/** Segment download chart data for video (or muxed) segments. */
export interface SegmentColumns {
  t: number[];
  downloadMs: number[];
  headroom: Array<number | null>;
}

/**
 * What the player page draws, sent by the worker. Parts that did not change
 * since the last view are left out; the first view after a reset has them all.
 */
export interface PlayerView {
  /** The window the playback's reading covers, from the session (null before a playback). */
  observed?: Observed | null;
  ladder?: Rendition[];
  currentLevel?: Partial<Record<MediaKind, number>>;
  log?: LogEntry[];
  /** The whole series, after a reset or when the last view is too far behind. */
  samples?: SampleColumns;
  segments?: SegmentColumns;
  /** Otherwise only the points added since the last view, and how many old ones left. */
  samplesDelta?: ColumnsDelta<SampleColumns>;
  segmentsDelta?: ColumnsDelta<SegmentColumns>;
  /** Timeline entries: all of them after a reset, otherwise those added since the last view. */
  timeline?: TimelineEntry[];
  timelineDelta?: { drop: number; add: TimelineEntry[] };
  /** Sent with any timeline change: the stalls and the start-up steps, whole. */
  stalls?: TimelineStall[];
  waterfall?: WaterfallStep[];
  summary: Summary;
  stalled: boolean;
}
