import { batch, computed, signal } from '@preact/signals';
import { applyColumnsDelta, type LogEntry, type MediaKind, type Observed, type PlayerView, type Rendition, type SampleColumns, type SegmentColumns, type Summary, type TimelineEntry, type TimelineStall, type WaterfallStep } from '@segvue/core';
import { sameFields, sameWindow } from '../lib/same';
import { mergePlayerViews } from '../lib/view-merge';

// Fresh arrays each time: chart deltas are applied to them in place.
const emptySamples = (): SampleColumns => ({ t: [], latency: [], levelMbps: [], estimateMbps: [], bufferAhead: [] });
const emptySegments = (): SegmentColumns => ({ t: [], downloadMs: [], headroom: [] });

/**
 * One stream's playback data, split into a signal per part. The worker sends
 * only the parts that changed, so only the components that read those parts
 * redraw. While the page is hidden, views are combined and drawn once it shows.
 */
export class PlaybackStore {
  readonly ladder = signal<Rendition[]>([]);
  readonly currentLevel = signal<Partial<Record<MediaKind, number>>>({});
  readonly samples = signal<SampleColumns>(emptySamples());
  readonly segments = signal<SegmentColumns>(emptySegments());
  readonly log = signal<LogEntry[]>([]);
  readonly summary = signal<Summary | null>(null);
  readonly stalled = signal(false);
  /** The window the playback's reading covers, as the core's session measured it. */
  readonly observed = signal<Observed | null>(null);
  readonly timeline = signal<TimelineEntry[]>([]);
  readonly stalls = signal<TimelineStall[]>([]);
  readonly waterfall = signal<WaterfallStep[]>([]);

  readonly hasData = computed(() => this.summary.value !== null);
  readonly segmentCount = computed(() => this.summary.value?.segmentCount ?? 0);

  private hidden = false;
  private pending: PlayerView | null = null;
  /**
   * The chart columns as the worker last described them. Deltas are applied
   * here as they arrive, even while hidden, since each one builds on the last.
   */
  private sampleCols: SampleColumns = this.samples.value;
  private segmentCols: SegmentColumns = this.segments.value;
  private timelineList: TimelineEntry[] = [];

  apply(view: PlayerView): void {
    if (view.samples) this.sampleCols = view.samples;
    else if (view.samplesDelta) this.sampleCols = applyColumnsDelta(this.sampleCols, view.samplesDelta);
    if (view.segments) this.segmentCols = view.segments;
    else if (view.segmentsDelta) this.segmentCols = applyColumnsDelta(this.segmentCols, view.segmentsDelta);
    if (view.timeline) this.timelineList = view.timeline;
    else if (view.timelineDelta) this.timelineList = this.timelineList.slice(view.timelineDelta.drop).concat(view.timelineDelta.add);
    if (view.timelineDelta) {
      // Like the charts: from here on the view carries the whole list.
      const { timelineDelta: _d, ...rest } = view;
      view = { ...rest, timeline: this.timelineList };
    }
    const charts = Boolean(view.samples || view.samplesDelta || view.segments || view.segmentsDelta);
    if (charts) {
      // From here on the view carries the columns themselves, which a hidden page merges like any part.
      const { samplesDelta: _s, segmentsDelta: _g, ...rest } = view;
      view = { ...rest };
      if (_s || rest.samples) view.samples = this.sampleCols;
      if (_g || rest.segments) view.segments = this.segmentCols;
    }
    if (this.hidden) {
      this.pending = mergePlayerViews(this.pending, view);
      return;
    }
    batch(() => {
      if (view.ladder) this.ladder.value = view.ladder;
      if (view.currentLevel && !sameFields(this.currentLevel.value, view.currentLevel)) this.currentLevel.value = view.currentLevel;
      if (view.log) this.log.value = view.log;
      if (view.samples) this.samples.value = view.samples;
      if (view.segments) this.segments.value = view.segments;
      if (view.timeline) this.timeline.value = view.timeline;
      if (view.stalls) this.stalls.value = view.stalls;
      if (view.waterfall) this.waterfall.value = view.waterfall;
      if (!this.summary.value || !sameFields(this.summary.value, view.summary)) this.summary.value = view.summary;
      this.stalled.value = view.stalled;
      if (view.observed !== undefined && !sameWindow(this.observed.value, view.observed)) this.observed.value = view.observed;
    });
  }

  /** Stops drawing while hidden; draws what arrived meanwhile when shown again. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (hidden || !this.pending) return;
    const view = this.pending;
    this.pending = null;
    this.apply(view);
  }

  /** Clears everything for a new stream or a new worker. */
  reset(): void {
    this.pending = null;
    batch(() => {
      this.ladder.value = [];
      this.currentLevel.value = {};
      this.sampleCols = emptySamples();
      this.segmentCols = emptySegments();
      this.samples.value = this.sampleCols;
      this.segments.value = this.segmentCols;
      this.log.value = [];
      this.timelineList = [];
      this.timeline.value = [];
      this.stalls.value = [];
      this.waterfall.value = [];
      this.summary.value = null;
      this.stalled.value = false;
      this.observed.value = null;
    });
  }
}
