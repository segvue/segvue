import { tokenExpiry } from './token';
import { sampleColumns, segmentColumns } from './columns';
import { DEFAULT_OPTIONS, type AggregatorOptions, type MetricContext } from './metrics/context';
import { DownloadCollector } from './metrics/downloads';
import { DrmCollector } from './metrics/drm';
import { PlaybackCollector } from './metrics/playback';
import { PlaylistCollector } from './metrics/playlists';
import { QualityCollector } from './metrics/quality';
import { SampleCollector } from './metrics/samples';
import { TrackCollector } from './metrics/tracks';
import { RingBuffer } from './ring';
import type { LogBody, LogEntry, PlayerView, RawEvent, SessionEvent, Snapshot, SnapshotVersions, Summary } from './types';

export type { AggregatorOptions } from './metrics/context';

/**
 * Turns raw player events into chart series, a running summary and an event log.
 * Each group of figures lives in its own collector under metrics/; this class
 * routes events to them and assembles what the page draws.
 * Pure and DOM-free so it can run in a Web Worker, in tests and in other apps.
 */
export class Aggregator {
  private readonly opts: Required<AggregatorOptions>;
  private session: SessionEvent | null = null;
  private lastT = 0;
  private log: RingBuffer<LogEntry>;
  private logSeq = 0;
  private versions: SnapshotVersions = { ladder: 0, segments: 0, samples: 0, log: 0 };
  private quality!: QualityCollector;
  private playback!: PlaybackCollector;
  private playlists!: PlaylistCollector;
  private samples!: SampleCollector;
  private downloads!: DownloadCollector;
  private drm!: DrmCollector;
  private tracks!: TrackCollector;

  constructor(options: AggregatorOptions = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
    this.log = new RingBuffer(this.opts.maxLog);
    this.build();
  }

  private build(): void {
    const ctx: MetricContext = {
      opts: this.opts,
      now: () => this.lastT,
      log: (body) => this.addLog(body),
      changed: (part) => {
        this.versions[part] += 1;
      },
    };
    this.quality = new QualityCollector(ctx);
    this.playback = new PlaybackCollector(ctx);
    this.playlists = new PlaylistCollector(ctx);
    this.samples = new SampleCollector(ctx, this.quality);
    this.downloads = new DownloadCollector(ctx, this.quality, this.samples);
    this.drm = new DrmCollector(ctx);
    this.tracks = new TrackCollector(ctx);
  }

  reset(): void {
    // Change counters and log ids keep moving so the UI never mistakes new data for old.
    this.session = null;
    this.lastT = 0;
    this.log = new RingBuffer(this.opts.maxLog);
    for (const part of Object.keys(this.versions) as (keyof SnapshotVersions)[]) this.versions[part] += 1;
    this.build();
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
        this.quality.setLadder(e.renditions);
        return;
      case 'levelSwitch':
        this.quality.switchTo(e);
        return;
      case 'segment':
        this.downloads.add(e);
        return;
      case 'sample':
        this.samples.add(e);
        return;
      case 'drm':
        this.drm.apply(e);
        return;
      case 'track':
        this.tracks.apply(e);
        return;
      case 'adBreak':
        this.tracks.adBreak(e);
        return;
      case 'stallStart':
        if (!this.playback.stalled) this.tracks.stallAt(e.position);
        this.playback.apply(e);
        return;
      case 'playlist':
        this.playlists.loaded(e.t, e.key, e.live, e.targetDuration, e.firstSequence, e.lastSequence);
        this.playlists.lowLatency(e.partTarget, e.lowLatencyMode);
        return;
      default:
        this.playback.apply(e);
    }
  }

  private addLog(body: LogBody): void {
    this.logSeq += 1;
    this.log.push({ ...body, id: this.logSeq } as LogEntry);
    this.versions.log += 1;
  }

  summary(): Summary {
    const token = this.session ? tokenExpiry(this.session.url) : null;
    return {
      tokenExpiresAt: token?.at ?? null,
      tokenSource: token?.source ?? null,
      tokenExpired: token !== null && token.at <= Date.now(),
      ...this.downloads.figures(),
      ...this.playback.figures(),
      ...this.quality.figures(),
      ...this.samples.figures(),
      ...this.playlists.figures(),
      ...this.drm.figures(),
      ...this.tracks.figures(),
    };
  }

  snapshot(): Snapshot {
    return {
      session: this.session,
      ladder: [...this.quality.ladder],
      currentLevel: { ...this.quality.currentLevel },
      segments: this.downloads.points.toArray(),
      samples: this.samples.points.toArray(),
      log: this.log.toArray(),
      summary: this.summary(),
      stalled: this.playback.stalled,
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
    const view: PlayerView = { summary: this.summary(), stalled: this.playback.stalled };
    if (!sent || sent.ladder !== v.ladder) {
      view.ladder = [...this.quality.ladder];
      view.currentLevel = { ...this.quality.currentLevel };
    }
    if (!sent || sent.log !== v.log) view.log = this.log.toArray();
    if (!sent || sent.samples !== v.samples) view.samples = sampleColumns(this.samples.points.toArray());
    if (!sent || sent.segments !== v.segments) view.segments = segmentColumns(this.downloads.points.toArray());
    return view;
  }
}
