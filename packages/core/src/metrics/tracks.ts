import type { AdBreakEvent, Summary, TrackEvent, TrackKind } from '../types';
import type { MetricContext } from './context';

type TrackFigures = Pick<
  Summary,
  'audioTrackCount' | 'subtitleTrackCount' | 'audioTrack' | 'subtitleTrack' | 'trackSwitchCount' | 'maxTrackSwitchMs' | 'trackFailCount' | 'adBreakCount' | 'adBoundaryStallCount'
>;

/** A stall this close to an ad break's start or end (media seconds) counts as at the boundary. */
const BOUNDARY_BEFORE_S = 1;
const BOUNDARY_AFTER_S = 3;

/** Audio and subtitle tracks: what is offered, switches and their time, failures; and ad breaks. */
export class TrackCollector {
  private counts: Record<TrackKind, number> = { audio: 0, subtitle: 0 };
  private current: Record<TrackKind, string | null> = { audio: null, subtitle: null };
  private picked: Record<TrackKind, boolean> = { audio: false, subtitle: false };
  private pending: Record<TrackKind, number | null> = { audio: null, subtitle: null };
  private switchCount = 0;
  private maxSwitchMs: number | null = null;
  private failCount = 0;
  private readonly breaks = new Map<string, { start: number | null; duration: number | null }>();
  private boundaryStalls = 0;

  constructor(private readonly ctx: MetricContext) {}

  apply(e: TrackEvent): void {
    switch (e.phase) {
      case 'list':
        this.counts[e.kind] = e.count;
        return;
      case 'switching':
        this.pending[e.kind] = e.t;
        return;
      case 'switched': {
        const start = this.pending[e.kind];
        this.pending[e.kind] = null;
        this.current[e.kind] = e.label;
        // The player's own pick at start-up is not a change.
        if (!this.picked[e.kind]) {
          this.picked[e.kind] = true;
          return;
        }
        const durationMs = start === null ? null : Math.max(0, e.t - start);
        this.switchCount += 1;
        if (durationMs !== null) this.maxSwitchMs = Math.max(this.maxSwitchMs ?? 0, durationMs);
        this.ctx.log({ kind: 'trackSwitch', t: e.t, trackKind: e.kind, label: e.label, durationMs });
        return;
      }
      case 'failed':
        this.failCount += 1;
        this.pending[e.kind] = null;
        this.ctx.log({ kind: 'trackFailed', t: e.t, trackKind: e.kind, label: e.label, detail: e.detail });
        return;
    }
  }

  adBreak(e: AdBreakEvent): void {
    if (this.breaks.has(e.id)) return;
    this.breaks.set(e.id, { start: e.start, duration: e.duration });
    this.ctx.log({ kind: 'adBreak', t: e.t, start: e.start, duration: e.duration, source: e.source });
  }

  /** A stall began at this media position: was it at an ad break's start or end? */
  stallAt(position: number): void {
    for (const b of this.breaks.values()) {
      if (b.start === null) continue;
      const edges = b.duration === null ? [b.start] : [b.start, b.start + b.duration];
      if (edges.some((edge) => position >= edge - BOUNDARY_BEFORE_S && position <= edge + BOUNDARY_AFTER_S)) {
        this.boundaryStalls += 1;
        return;
      }
    }
  }

  figures(): TrackFigures {
    return {
      audioTrackCount: this.counts.audio,
      subtitleTrackCount: this.counts.subtitle,
      audioTrack: this.current.audio,
      subtitleTrack: this.current.subtitle,
      trackSwitchCount: this.switchCount,
      maxTrackSwitchMs: this.maxSwitchMs,
      trackFailCount: this.failCount,
      adBreakCount: this.breaks.size,
      adBoundaryStallCount: this.boundaryStalls,
    };
  }
}
