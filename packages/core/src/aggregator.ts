import { sampleColumns, segmentColumns } from './columns';
import { RingBuffer } from './ring';
import { RollingValues } from './stats';
import { BusyTime, slope } from './trend';
import type {
  LogBody,
  LogEntry,
  MediaKind,
  PlayerView,
  RawEvent,
  Rendition,
  RenditionTime,
  SamplePoint,
  SegmentPoint,
  SessionEvent,
  Snapshot,
  SnapshotVersions,
  StartupState,
  Summary,
} from './types';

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
}

const DEFAULTS: Required<AggregatorOptions> = {
  maxPoints: 3000,
  maxLog: 500,
  lowHeadroomThreshold: 1,
  lowBufferSeconds: 10,
  maxStats: 5000,
};

/** hls.js reports these while the buffer runs dry; they are stalls, already counted as such. */
const STALL_CODES = new Set(['bufferStalledError', 'bufferNudgeOnStall', 'bufferSeekOverHole']);

/** Windows for trends, milliseconds. */
const DROP_WINDOW_MS = 10_000;
const BUFFER_WINDOW_MS = 20_000;
const LATENCY_WINDOW_MS = 60_000;
/** A live playlist reload this many target durations late is logged. */
const PLAYLIST_LATE_FACTOR = 1.5;
/** The buffer counts as falling below this slope (seconds per second). */
const FALLING_TREND = -0.25;

const isVideo = (kind: MediaKind) => kind === 'main' || kind === 'video';

/**
 * Turns raw player events into chart series, a running summary and an event log.
 * Pure and DOM-free so it can run in a Web Worker, in tests and in a future web app.
 */
export class Aggregator {
  private readonly opts: Required<AggregatorOptions>;
  private session: SessionEvent | null = null;
  private ladder: Rendition[] = [];
  private currentLevel: Partial<Record<MediaKind, number>> = {};
  private segments: RingBuffer<SegmentPoint>;
  private samples: RingBuffer<SamplePoint>;
  private log: RingBuffer<LogEntry>;
  private stallStartT: number | null = null;
  private stallStartPos = 0;
  private playRequestT: number | null = null;
  private startupMs: number | null = null;
  /** Latest event time: "now" for things still in progress. */
  private lastT = 0;

  // Running totals that must survive series trimming.
  private segmentCount = 0;
  private totalBytes = 0;
  private mediaBits = 0;
  private busy = new BusyTime();
  private ttfbs: RollingValues;
  private downloads: RollingValues;
  private headrooms: RollingValues;
  private bitrateRatios: RollingValues;
  private peakBitrateRatio: number | null = null;
  private mediaSegments = 0;
  private slowCount = 0;
  private logSeq = 0;
  private versions = { ladder: 0, segments: 0, samples: 0, log: 0 };
  private minHeadroom: number | null = null;
  private stallCount = 0;
  private totalStallMs = 0;
  private seekCount = 0;
  private totalSeekMs = 0;
  private switchCount = 0;
  private downswitchCount = 0;
  private manualSwitchCount = 0;
  private errorCount = 0;
  private fatalErrorCount = 0;
  private abandonedCount = 0;
  private abandonedBytes = 0;
  private abandonedMs = 0;
  private renditionMs = new Map<string, RenditionTime>();
  private playedMs = 0;
  private playedBits = 0;
  private lastSample: SamplePoint | null = null;
  private lastLive: boolean | null = null;
  private lastTargetLatency: number | null = null;
  private lastPlaybackRate: number | null = null;
  private lastSize: { width: number; height: number } | null = null;
  private bufferFalling = false;
  private playlistLoads = new Map<string, number>();
  private playlistLateCount = 0;
  private maxPlaylistGapMs: number | null = null;

  constructor(options: AggregatorOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
    this.segments = new RingBuffer(this.opts.maxPoints);
    this.samples = new RingBuffer(this.opts.maxPoints);
    this.log = new RingBuffer(this.opts.maxLog);
    this.ttfbs = new RollingValues(this.opts.maxStats);
    this.downloads = new RollingValues(this.opts.maxStats);
    this.headrooms = new RollingValues(this.opts.maxStats);
    this.bitrateRatios = new RollingValues(this.opts.maxStats);
  }

  reset(): void {
    // Keep the change counters moving so the UI never mistakes new data for old.
    const versions = { ...this.versions };
    const logSeq = this.logSeq;
    Object.assign(this, new Aggregator(this.opts));
    this.versions = { ladder: versions.ladder + 1, segments: versions.segments + 1, samples: versions.samples + 1, log: versions.log + 1 };
    this.logSeq = logSeq;
  }

  push(events: readonly RawEvent[]): void {
    for (const event of events) this.apply(event);
  }

  private apply(e: RawEvent): void {
    if (e.type !== 'session') this.lastT = Math.max(this.lastT, e.t);
    switch (e.type) {
      case 'session':
        this.reset();
        this.session = e;
        return;
      case 'ladder':
        this.ladder = [...e.renditions].sort((a, b) =>
          a.kind === b.kind ? b.bitrate - a.bitrate : a.kind.localeCompare(b.kind),
        );
        this.versions.ladder += 1;
        return;
      case 'segment':
        this.addSegment(e);
        return;
      case 'segmentAbandoned': {
        const durationMs = Math.max(0, e.tEnd - e.tRequest);
        this.abandonedCount += 1;
        this.abandonedBytes += Math.max(0, e.bytes);
        this.abandonedMs += durationMs;
        this.addLog({ kind: 'abandoned', t: e.t, mediaKind: e.kind, level: e.level, reason: e.reason, bytes: Math.max(0, e.bytes), durationMs });
        return;
      }
      case 'levelSwitch': {
        const from = this.currentLevel[e.kind] ?? null;
        if (from === e.to) return;
        this.currentLevel[e.kind] = e.to;
        this.versions.ladder += 1;
        const bitrate = this.findRendition(e.kind, e.to)?.bitrate ?? null;
        const before = from === null ? null : (this.findRendition(e.kind, from)?.bitrate ?? null);
        const direction = before === null || bitrate === null || before === bitrate ? null : bitrate < before ? 'down' : 'up';
        const manual = e.manual === true;
        // The first selection is not a switch.
        if (from !== null) {
          if (manual) this.manualSwitchCount += 1;
          else {
            this.switchCount += 1;
            if (direction === 'down') this.downswitchCount += 1;
          }
        }
        this.addLog({ kind: 'switch', t: e.t, mediaKind: e.kind, from, to: e.to, bitrate, manual, direction });
        return;
      }
      case 'playRequest':
        if (this.playRequestT === null) this.playRequestT = e.t;
        return;
      case 'startup':
        if (this.startupMs === null) this.startupMs = Math.max(0, e.t - (this.playRequestT ?? 0));
        return;
      case 'seek':
        this.seekCount += 1;
        this.totalSeekMs += Math.max(0, e.durationMs);
        this.addLog({ kind: 'seek', t: e.t, durationMs: Math.max(0, e.durationMs) });
        return;
      case 'playlist':
        this.addPlaylist(e.t, e.key, e.live, e.targetDuration);
        return;
      case 'stallStart':
        if (this.stallStartT !== null) return;
        this.stallStartT = e.t;
        this.stallStartPos = e.position;
        this.stallCount += 1;
        return;
      case 'stallEnd': {
        if (this.stallStartT === null) return;
        const durationMs = Math.max(0, e.t - this.stallStartT);
        this.totalStallMs += durationMs;
        this.addLog({ kind: 'stall', t: this.stallStartT, position: this.stallStartPos, durationMs });
        this.stallStartT = null;
        return;
      }
      case 'error': {
        const stallRelated = STALL_CODES.has(e.code);
        if (!stallRelated) this.errorCount += 1;
        if (e.fatal) this.fatalErrorCount += 1;
        this.addLog({
          kind: 'error',
          t: e.t,
          fatal: e.fatal,
          category: e.category,
          code: e.code,
          stallRelated,
          ...(e.url ? { url: e.url } : {}),
        });
        return;
      }
      case 'sample':
        this.addSample(e);
        return;
    }
  }

  private addSample(e: Extract<RawEvent, { type: 'sample' }>): void {
    const prev = this.lastSample;
    // Time played at each rendition, and the time-weighted bitrate.
    if (prev && prev.playing) {
      const dt = Math.max(0, e.t - prev.t);
      const level = this.currentLevel.video ?? this.currentLevel.main;
      if (level !== undefined) {
        const kind: MediaKind = this.currentLevel.video !== undefined ? 'video' : 'main';
        const key = `${kind}:${level}`;
        const entry = this.renditionMs.get(key) ?? { kind, index: level, ms: 0 };
        entry.ms += dt;
        this.renditionMs.set(key, entry);
      }
      if (prev.levelBitrate !== null) {
        this.playedMs += dt;
        this.playedBits += (prev.levelBitrate * dt) / 1000;
      }
    }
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
    this.samples.push(point);
    this.lastSample = point;
    if (e.live !== undefined) this.lastLive = e.live;
    if (e.targetLatency !== undefined) this.lastTargetLatency = e.targetLatency;
    if (e.playbackRate !== undefined) this.lastPlaybackRate = e.playbackRate;
    if (e.width && e.height) this.lastSize = { width: e.width, height: e.height };
    this.versions.samples += 1;

    // A buffer that keeps falling while low is logged once until it recovers.
    const trend = this.bufferTrend();
    const falling = e.playing && trend !== null && trend < FALLING_TREND && point.bufferAhead < this.opts.lowBufferSeconds;
    if (falling && !this.bufferFalling) this.addLog({ kind: 'bufferFalling', t: e.t, bufferAhead: point.bufferAhead, trend });
    this.bufferFalling = falling || (this.bufferFalling && (trend ?? 0) < 0 && point.bufferAhead < this.opts.lowBufferSeconds);
  }

  private addPlaylist(t: number, key: string, live: boolean, targetDuration: number | null): void {
    const previous = this.playlistLoads.get(key);
    this.playlistLoads.set(key, t);
    if (!live || previous === undefined || targetDuration === null || targetDuration <= 0) return;
    const gapMs = t - previous;
    this.maxPlaylistGapMs = Math.max(this.maxPlaylistGapMs ?? 0, gapMs);
    const targetMs = targetDuration * 1000;
    if (gapMs > targetMs * PLAYLIST_LATE_FACTOR) {
      this.playlistLateCount += 1;
      this.addLog({ kind: 'playlistLate', t, gapMs, targetMs });
    }
  }

  private addSegment(e: Extract<RawEvent, { type: 'segment' }>): void {
    const ttfbMs = Math.max(0, e.tFirstByte - e.tRequest);
    const downloadMs = Math.max(0, e.tEnd - e.tRequest);
    const isMedia = e.duration !== null && e.duration > 0;
    const throughputBps = downloadMs > 0 ? (e.bytes * 8 * 1000) / downloadMs : null;
    const headroom = isMedia && downloadMs > 0 ? ((e.duration as number) * 1000) / downloadMs : null;
    const bitrateBps = isMedia ? (e.bytes * 8) / (e.duration as number) : null;

    this.segmentCount += 1;
    this.totalBytes += e.bytes;
    if (isMedia) {
      this.mediaSegments += 1;
      this.ttfbs.push(ttfbMs);
      this.downloads.push(downloadMs);
      if (downloadMs > 0) {
        this.mediaBits += e.bytes * 8;
        this.busy.add(e.tRequest, e.tEnd);
      }
    }
    if (headroom !== null) {
      this.headrooms.push(headroom);
      this.minHeadroom = this.minHeadroom === null ? headroom : Math.min(this.minHeadroom, headroom);
      if (headroom < this.opts.lowHeadroomThreshold) {
        this.slowCount += 1;
        // With a full buffer one slow segment is harmless; log only when it can lead to a stall.
        const buffer = this.lastSample?.bufferAhead ?? null;
        if (buffer === null || buffer < this.opts.lowBufferSeconds) {
          this.addLog({ kind: 'lowHeadroom', t: e.tEnd, level: e.level, headroom, bufferAhead: buffer });
        }
      }
    }
    // Actual against declared bitrate, for video renditions the ladder describes.
    if (bitrateBps !== null && e.level !== null && isVideo(e.kind)) {
      const rendition = this.findRendition(e.kind, e.level);
      if (rendition && rendition.bitrate > 0) {
        this.bitrateRatios.push(bitrateBps / (rendition.averageBitrate ?? rendition.bitrate));
        const peak = bitrateBps / rendition.bitrate;
        this.peakBitrateRatio = this.peakBitrateRatio === null ? peak : Math.max(this.peakBitrateRatio, peak);
      }
    }

    this.segments.push({
      t: e.tEnd,
      kind: e.kind,
      level: e.level,
      bytes: e.bytes,
      ttfbMs,
      downloadMs,
      throughputBps,
      headroom,
      bwEstimate: e.bwEstimate ?? null,
      bitrateBps,
    });
    this.versions.segments += 1;
  }

  private findRendition(kind: MediaKind, index: number): Rendition | undefined {
    return (
      this.ladder.find((r) => r.kind === kind && r.index === index) ??
      this.ladder.find((r) => r.index === index && (r.kind === 'main' || kind === 'main'))
    );
  }

  private addLog(body: LogBody): void {
    this.logSeq += 1;
    this.log.push({ ...body, id: this.logSeq } as LogEntry);
    this.versions.log += 1;
  }

  /** Samples within the last `windowMs`, oldest first. */
  private recentSamples(windowMs: number): SamplePoint[] {
    const out: SamplePoint[] = [];
    const from = this.lastT - windowMs;
    for (let i = this.samples.length - 1; i >= 0; i -= 1) {
      const s = this.samples.at(i) as SamplePoint;
      if (s.t < from) break;
      out.push(s);
    }
    return out.reverse();
  }

  private bufferTrend(): number | null {
    const recent = this.recentSamples(BUFFER_WINDOW_MS).filter((s) => s.playing);
    return slope(recent.map((s) => s.t / 1000), recent.map((s) => s.bufferAhead), 5);
  }

  private latencyTrend(): number | null {
    const recent = this.recentSamples(LATENCY_WINDOW_MS).filter((s) => s.liveLatency !== null);
    const perSecond = slope(recent.map((s) => s.t / 1000), recent.map((s) => s.liveLatency as number), 5);
    return perSecond === null ? null : perSecond * 60;
  }

  private recentDropRate(): number | null {
    const recent = this.recentSamples(DROP_WINDOW_MS).filter((s) => s.totalFrames !== null && s.droppedFrames !== null);
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (!first || !last || first === last) return null;
    const frames = (last.totalFrames as number) - (first.totalFrames as number);
    if (frames <= 0) return null;
    return Math.max(0, (last.droppedFrames as number) - (first.droppedFrames as number)) / frames;
  }

  private startupState(): StartupState {
    if (this.startupMs !== null) return 'started';
    if (this.fatalErrorCount > 0) return 'failed';
    return this.playRequestT === null ? 'waiting' : 'loading';
  }

  summary(): Summary {
    const currentStallMs = this.stallStartT === null ? 0 : Math.max(0, this.lastT - this.stallStartT);
    const last = this.lastSample;
    return {
      segmentCount: this.segmentCount,
      totalBytes: this.totalBytes,
      avgThroughputBps: this.busy.ms > 0 ? (this.mediaBits * 1000) / this.busy.ms : null,
      medianTtfbMs: this.ttfbs.percentile(50),
      p95TtfbMs: this.ttfbs.percentile(95),
      p95DownloadMs: this.downloads.percentile(95),
      minHeadroom: this.minHeadroom,
      p10Headroom: this.headrooms.percentile(10),
      slowShare: this.headrooms.size > 0 ? this.slowCount / Math.max(1, this.mediaSegments) : null,
      slowCount: this.slowCount,
      startupMs: this.startupMs,
      startupState: this.startupState(),
      stallCount: this.stallCount,
      totalStallMs: this.totalStallMs + currentStallMs,
      currentStallMs,
      seekCount: this.seekCount,
      totalSeekMs: this.totalSeekMs,
      switchCount: this.switchCount,
      downswitchCount: this.downswitchCount,
      manualSwitchCount: this.manualSwitchCount,
      errorCount: this.errorCount,
      fatalErrorCount: this.fatalErrorCount,
      abandonedCount: this.abandonedCount,
      abandonedBytes: this.abandonedBytes,
      abandonedMs: this.abandonedMs,
      droppedFrames: last?.droppedFrames ?? null,
      totalFrames: last?.totalFrames ?? null,
      recentDropRate: this.recentDropRate(),
      live: this.lastLive,
      liveLatency: last?.liveLatency ?? null,
      targetLatency: this.lastTargetLatency,
      latencyTrend: this.latencyTrend(),
      playbackRate: this.lastPlaybackRate,
      playlistLateCount: this.playlistLateCount,
      maxPlaylistGapMs: this.maxPlaylistGapMs,
      bufferAhead: last?.bufferAhead ?? null,
      bufferTrend: this.bufferTrend(),
      avgPlayedBitrate: this.playedMs > 0 ? (this.playedBits * 1000) / this.playedMs : null,
      renditionTime: [...this.renditionMs.values()].map((r) => ({ ...r })).sort((a, b) => b.ms - a.ms),
      bitrateRatio: this.bitrateRatios.percentile(50),
      peakBitrateRatio: this.peakBitrateRatio,
      videoWidth: this.lastSize?.width ?? null,
      videoHeight: this.lastSize?.height ?? null,
    };
  }

  snapshot(): Snapshot {
    return {
      session: this.session,
      ladder: [...this.ladder],
      currentLevel: { ...this.currentLevel },
      segments: this.segments.toArray(),
      samples: this.samples.toArray(),
      log: this.log.toArray(),
      summary: this.summary(),
      stalled: this.stallStartT !== null,
      versions: { ...this.versions },
    };
  }

  /** Change counters now, to pass back to view() as what was sent. */
  get partVersions(): SnapshotVersions {
    return { ...this.versions };
  }

  /**
   * What the player page draws. Parts whose counter matches `sent` are left
   * out; with `sent` null (after a reset or a new worker) all are included.
   */
  view(sent: SnapshotVersions | null): PlayerView {
    const v = this.versions;
    const view: PlayerView = { summary: this.summary(), stalled: this.stallStartT !== null };
    if (!sent || sent.ladder !== v.ladder) {
      view.ladder = [...this.ladder];
      view.currentLevel = { ...this.currentLevel };
    }
    if (!sent || sent.log !== v.log) view.log = this.log.toArray();
    if (!sent || sent.samples !== v.samples) view.samples = sampleColumns(this.samples.toArray());
    if (!sent || sent.segments !== v.segments) view.segments = segmentColumns(this.segments.toArray());
    return view;
  }
}
