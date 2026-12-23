import { batch, computed, signal } from '@preact/signals';
import type { LogEntry, MediaKind, PlayerView, Rendition, SampleColumns, SegmentColumns, Summary } from '@segvue/core';
import { sameFields } from '../lib/same';
import { mergePlayerViews } from '../lib/view-merge';

const EMPTY_SAMPLES: SampleColumns = { t: [], latency: [], levelMbps: [], estimateMbps: [], bufferAhead: [] };
const EMPTY_SEGMENTS: SegmentColumns = { t: [], downloadMs: [], headroom: [] };

/**
 * One stream's playback data, split into a signal per part. The worker sends
 * only the parts that changed, so only the components that read those parts
 * redraw. While the page is hidden, views are combined and drawn once it shows.
 */
export class PlaybackStore {
  readonly ladder = signal<Rendition[]>([]);
  readonly currentLevel = signal<Partial<Record<MediaKind, number>>>({});
  readonly samples = signal<SampleColumns>(EMPTY_SAMPLES);
  readonly segments = signal<SegmentColumns>(EMPTY_SEGMENTS);
  readonly log = signal<LogEntry[]>([]);
  readonly summary = signal<Summary | null>(null);
  readonly stalled = signal(false);

  readonly hasData = computed(() => this.summary.value !== null);
  readonly segmentCount = computed(() => this.summary.value?.segmentCount ?? 0);

  private hidden = false;
  private pending: PlayerView | null = null;

  apply(view: PlayerView): void {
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
      if (!this.summary.value || !sameFields(this.summary.value, view.summary)) this.summary.value = view.summary;
      this.stalled.value = view.stalled;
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
      this.samples.value = EMPTY_SAMPLES;
      this.segments.value = EMPTY_SEGMENTS;
      this.log.value = [];
      this.summary.value = null;
      this.stalled.value = false;
    });
  }
}
