import { batch, computed, signal } from '@preact/signals';
import type { LogEntry, MediaKind, Rendition, SamplePoint, SegmentPoint, Snapshot, SnapshotVersions, Summary } from '@segvue/core';
import { sameFields } from '../lib/same';

const UNSEEN: SnapshotVersions = { ladder: -1, segments: -1, samples: -1, log: -1 };

/**
 * One stream's playback data, split into a signal per part. A snapshot from
 * the worker updates only the parts that changed, so only the components
 * that read those parts redraw.
 */
export class PlaybackStore {
  readonly ladder = signal<Rendition[]>([]);
  readonly currentLevel = signal<Partial<Record<MediaKind, number>>>({});
  readonly segments = signal<SegmentPoint[]>([]);
  readonly samples = signal<SamplePoint[]>([]);
  readonly log = signal<LogEntry[]>([]);
  readonly summary = signal<Summary | null>(null);
  readonly stalled = signal(false);
  /** Change counters of the parts shown now; a new stream starts from unseen. */
  private seen: SnapshotVersions = UNSEEN;

  readonly hasData = computed(() => this.summary.value !== null);
  readonly segmentCount = computed(() => this.summary.value?.segmentCount ?? 0);

  apply(snap: Snapshot): void {
    const v = snap.versions;
    batch(() => {
      if (v.ladder !== this.seen.ladder) this.ladder.value = snap.ladder;
      if (v.segments !== this.seen.segments) this.segments.value = snap.segments;
      if (v.samples !== this.seen.samples) this.samples.value = snap.samples;
      if (v.log !== this.seen.log) this.log.value = snap.log;
      if (!sameFields(this.currentLevel.value, snap.currentLevel)) this.currentLevel.value = snap.currentLevel;
      if (!this.summary.value || !sameFields(this.summary.value, snap.summary)) this.summary.value = snap.summary;
      this.stalled.value = snap.stalled;
    });
    this.seen = { ...v };
  }

  /** Clears everything for a new stream, whose counters start again. */
  reset(): void {
    batch(() => {
      this.ladder.value = [];
      this.currentLevel.value = {};
      this.segments.value = [];
      this.samples.value = [];
      this.log.value = [];
      this.summary.value = null;
      this.stalled.value = false;
    });
    this.seen = UNSEEN;
  }
}
