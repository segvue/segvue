import { MpdParseCache } from './mpd-cache';
import { tokenExpiry } from './token';
import { dashLiveWindows, DashTimeNumbering } from './dash-live';
import { sampleColumns, segmentColumns } from './columns';
import { DEFAULT_OPTIONS, type AggregatorOptions, type MetricContext } from './metrics/context';
import { DownloadCollector } from './metrics/downloads';
import { DrmCollector } from './metrics/drm';
import { PlaybackCollector } from './metrics/playback';
import { PlaylistCollector } from './metrics/playlists';
import { QualityCollector } from './metrics/quality';
import { SampleCollector } from './metrics/samples';
import { TimelineCollector } from './metrics/timeline';
import { TrackCollector } from './metrics/tracks';
import { RingBuffer } from './ring';
import type { LogBody, LogEntry, PlayerView, RawEvent, SessionEvent, Snapshot, SnapshotVersions, Summary, ViewSent } from './types';

export type { AggregatorOptions } from './metrics/context';

/**
 * Turns raw player events into chart series, a running summary and an event log.
 * Each group of figures lives in its own collector under metrics/; this class
 * routes events to them and assembles what the page draws.
 * Pure and DOM-free so it can run in a Web Worker, in tests and in other apps.
 */
/** MPDs larger than this aren't followed; the manifest check still reads them. */
const MAX_MPD_CHARS = 16_000_000;

export class Aggregator {
  private readonly opts: Required<AggregatorOptions>;
  private mpdCache: MpdParseCache;
  private session: SessionEvent | null = null;
  private lastT = 0;
  private log: RingBuffer<LogEntry>;
  private logSeq = 0;
  private versions: SnapshotVersions = { ladder: 0, segments: 0, samples: 0, log: 0, timeline: 0 };
  /** Bumped on every reset, so a view never applies a delta to another session's charts. */
  private epoch = 0;
  private quality!: QualityCollector;
  private playback!: PlaybackCollector;
  private playlists!: PlaylistCollector;
  /** Numbers of $Time$ segments, kept from one MPD load to the next. */
  private dashNumbering = new DashTimeNumbering();
  private samples!: SampleCollector;
  private downloads!: DownloadCollector;
  private drm!: DrmCollector;
  private tracks!: TrackCollector;
  private timeline!: TimelineCollector;

  constructor(options: AggregatorOptions = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
    this.mpdCache = new MpdParseCache(this.opts.reuseMpdParse);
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
    this.timeline = new TimelineCollector(ctx);
  }

  reset(): void {
    // Change counters and log ids keep moving so the UI never mistakes new data for old.
    this.session = null;
    this.lastT = 0;
    this.log = new RingBuffer(this.opts.maxLog);
    this.epoch += 1;
    this.dashNumbering = new DashTimeNumbering();
    this.mpdCache = new MpdParseCache(this.opts.reuseMpdParse);
    for (const part of Object.keys(this.versions) as (keyof SnapshotVersions)[]) this.versions[part] += 1;
    this.build();
  }

  push(events: readonly RawEvent[]): void {
    for (const event of events) this.apply(event);
  }

  private apply(e: RawEvent): void {
    if (e.type !== 'session') this.lastT = Math.max(this.lastT, e.t);
    if (e.type !== 'session') this.timeline.apply(e);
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
        this.playback.segmentArrived(e);
        if (e.chunked) this.playlists.lowLatency(undefined, true);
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
      case 'manifest':
        return;
      case 'mpd':
        this.mpdLoaded(e.t, e.url, e.text);
        return;
      case 'playlist':
        this.playlists.loaded(e.t, e.key, e.live, e.targetDuration, e.firstSequence, e.lastSequence);
        this.playlists.lowLatency(e.partTarget, e.lowLatencyMode);
        return;
      default:
        this.playback.apply(e);
    }
  }

  /** A live MPD load: each adaptation set is followed like an HLS media playlist, and the MPD's reloads against minimumUpdatePeriod. */
  private mpdLoaded(t: number, url: string, text: string): void {
    if (text.length > MAX_MPD_CHARS) return;
    let mpd;
    try {
      mpd = this.mpdCache.parse(text, url);
    } catch {
      return;
    }
    if (!mpd) return;
    this.timeline.dashManifest(mpd.representations.some((r) => r.contentType === 'audio'));
    if (mpd.type !== 'dynamic') return;
    const every = mpd.minimumUpdatePeriod !== null && mpd.minimumUpdatePeriod > 0 ? mpd.minimumUpdatePeriod : null;
    this.playlists.loaded(t, 'mpd', true, null, null, null, every);
    for (const w of dashLiveWindows(mpd, this.dashNumbering)) this.playlists.loaded(t, w.key, true, w.segmentDuration, w.first, w.last, null);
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
      ...this.timeline.figures(),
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

  /** What a view made now carries, to pass back to the next view() as what was sent. */
  get partVersions(): ViewSent {
    return {
      ...this.versions,
      epoch: this.epoch,
      samplesPushed: this.samples.points.total,
      samplesDropped: this.samples.points.total - this.samples.points.length,
      segmentsPushed: this.downloads.points.total,
      segmentsDropped: this.downloads.chartDropped,
      timelinePushed: this.timeline.entries.total,
      timelineDropped: this.timeline.entries.total - this.timeline.entries.length,
    };
  }

  /**
   * What the player page draws. Parts whose counter matches `sent` are left
   * out; with `sent` null (after a reset or a new worker) all are included.
   * Chart series come as deltas (points dropped from the start, points
   * added) when the page holds the earlier ones, so a long session doesn't
   * resend thousands of points every view.
   */
  view(sent: ViewSent | null): PlayerView {
    const v = this.versions;
    const fresh = !sent || sent.epoch !== this.epoch;
    const view: PlayerView = { summary: this.summary(), stalled: this.playback.stalled };
    if (fresh || sent.ladder !== v.ladder) {
      view.ladder = [...this.quality.ladder];
      view.currentLevel = { ...this.quality.currentLevel };
    }
    if (fresh || sent.log !== v.log) view.log = this.log.toArray();
    const now = this.partVersions;
    if (fresh || sent.samples !== v.samples) {
      const points = this.samples.points;
      const added = fresh ? Infinity : now.samplesPushed - sent.samplesPushed;
      if (fresh || added >= points.length) view.samples = sampleColumns(points.toArray());
      else view.samplesDelta = { drop: now.samplesDropped - sent.samplesDropped, add: sampleColumns(points.newest(added)) };
    }
    if (fresh || sent.segments !== v.segments) {
      const points = this.downloads.points;
      const added = fresh ? Infinity : now.segmentsPushed - sent.segmentsPushed;
      if (fresh || added >= points.length) view.segments = segmentColumns(points.toArray());
      else view.segmentsDelta = { drop: now.segmentsDropped - sent.segmentsDropped, add: segmentColumns(points.newest(added)) };
    }
    if (fresh || sent.timeline !== v.timeline) {
      const entries = this.timeline.entries;
      const added = fresh ? Infinity : now.timelinePushed - sent.timelinePushed;
      if (fresh || added >= entries.length) view.timeline = entries.toArray();
      else view.timelineDelta = { drop: now.timelineDropped - sent.timelineDropped, add: entries.newest(added) };
      view.stalls = this.timeline.stalls;
      view.waterfall = this.timeline.waterfall();
    }
    return view;
  }
}
