import { sampleColumns, segmentColumns } from './columns';
import { RingBuffer } from './ring';
import { RollingValues } from './stats';
import type {
  LogBody,
  LogEntry,
  MediaKind,
  PlayerView,
  RawEvent,
  Rendition,
  SamplePoint,
  SegmentPoint,
  SessionEvent,
  Snapshot,
  SnapshotVersions,
  Summary,
} from './types';

export interface AggregatorOptions {
  /** Max points kept per time series. Oldest points are dropped first. */
  maxPoints?: number;
  /** Max log entries kept. */
  maxLog?: number;
  /** Segments with headroom below this are logged as `lowHeadroom`. */
  lowHeadroomThreshold?: number;
  /** Media segments kept for the median and 95th percentile (the most recent ones). */
  maxStats?: number;
}

const DEFAULTS: Required<AggregatorOptions> = {
  maxPoints: 3000,
  maxLog: 500,
  lowHeadroomThreshold: 1,
  maxStats: 5000,
};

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
  private startupMs: number | null = null;

  // Running totals that must survive series trimming.
  private segmentCount = 0;
  private totalBytes = 0;
  private mediaBits = 0;
  private mediaDownloadMs = 0;
  private ttfbs: RollingValues;
  private downloads: RollingValues;
  private logSeq = 0;
  private versions = { ladder: 0, segments: 0, samples: 0, log: 0 };
  private minHeadroom: number | null = null;
  private stallCount = 0;
  private totalStallMs = 0;
  private switchCount = 0;
  private errorCount = 0;
  private fatalErrorCount = 0;

  constructor(options: AggregatorOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
    this.segments = new RingBuffer(this.opts.maxPoints);
    this.samples = new RingBuffer(this.opts.maxPoints);
    this.log = new RingBuffer(this.opts.maxLog);
    this.ttfbs = new RollingValues(this.opts.maxStats);
    this.downloads = new RollingValues(this.opts.maxStats);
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
      case 'levelSwitch': {
        const from = this.currentLevel[e.kind] ?? null;
        if (from === e.to) return;
        this.currentLevel[e.kind] = e.to;
        this.versions.ladder += 1;
        // The first selection is not a switch.
        if (from !== null) this.switchCount += 1;
        const bitrate = this.findRendition(e.kind, e.to)?.bitrate ?? null;
        this.addLog({ kind: 'switch', t: e.t, mediaKind: e.kind, from, to: e.to, bitrate });
        return;
      }
      case 'startup':
        if (this.startupMs === null) this.startupMs = e.t;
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
      case 'error':
        this.errorCount += 1;
        if (e.fatal) this.fatalErrorCount += 1;
        this.addLog({
          kind: 'error',
          t: e.t,
          fatal: e.fatal,
          category: e.category,
          code: e.code,
          ...(e.url ? { url: e.url } : {}),
        });
        return;
      case 'sample':
        this.samples.push({
          t: e.t,
          bufferAhead: Math.max(0, e.bufferAhead),
          levelBitrate: e.levelBitrate,
          bwEstimate: e.bwEstimate,
        });
        this.versions.samples += 1;
        return;
    }
  }

  private addSegment(e: Extract<RawEvent, { type: 'segment' }>): void {
    const ttfbMs = Math.max(0, e.tFirstByte - e.tRequest);
    const downloadMs = Math.max(0, e.tEnd - e.tRequest);
    const isMedia = e.duration !== null && e.duration > 0;
    const throughputBps = downloadMs > 0 ? (e.bytes * 8 * 1000) / downloadMs : null;
    const headroom =
      isMedia && downloadMs > 0 ? ((e.duration as number) * 1000) / downloadMs : null;

    this.segmentCount += 1;
    this.totalBytes += e.bytes;
    if (isMedia) {
      this.ttfbs.push(ttfbMs);
      this.downloads.push(downloadMs);
      if (downloadMs > 0) {
        this.mediaBits += e.bytes * 8;
        this.mediaDownloadMs += downloadMs;
      }
    }
    if (headroom !== null) {
      this.minHeadroom = this.minHeadroom === null ? headroom : Math.min(this.minHeadroom, headroom);
      if (headroom < this.opts.lowHeadroomThreshold) {
        this.addLog({ kind: 'lowHeadroom', t: e.tEnd, level: e.level, headroom });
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

  summary(): Summary {
    return {
      segmentCount: this.segmentCount,
      totalBytes: this.totalBytes,
      avgThroughputBps:
        this.mediaDownloadMs > 0 ? (this.mediaBits * 1000) / this.mediaDownloadMs : null,
      medianTtfbMs: this.ttfbs.percentile(50),
      p95DownloadMs: this.downloads.percentile(95),
      minHeadroom: this.minHeadroom,
      startupMs: this.startupMs,
      stallCount: this.stallCount,
      totalStallMs: this.totalStallMs,
      switchCount: this.switchCount,
      errorCount: this.errorCount,
      fatalErrorCount: this.fatalErrorCount,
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
