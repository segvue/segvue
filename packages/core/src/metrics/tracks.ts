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
  /** The pending switch is one the viewer asked for, not the player's own. */
  private requested: Record<TrackKind, boolean> = { audio: false, subtitle: false };
  private switchCount = 0;
  private maxSwitchMs: number | null = null;
  private failCount = 0;
  private readonly breaks = new Map<string, { start: number | null; duration: number | null }>();
  private readonly periods = new Map<string, { start: number | null; duration: number | null }>();
  private boundaryStalls = 0;

  constructor(private readonly ctx: MetricContext) {}

  apply(e: TrackEvent): void {
    switch (e.phase) {
      case 'list':
        this.counts[e.kind] = e.count;
        return;
      case 'switching':
        // The player reports the viewer's switch again as its own; keep the time it was asked for.
        if (e.requested) {
          this.pending[e.kind] = e.t;
          this.requested[e.kind] = true;
        } else if (!this.requested[e.kind]) this.pending[e.kind] = e.t;
        return;
      case 'switched': {
        const start = this.pending[e.kind];
        const requested = this.requested[e.kind];
        // dash.js tells of one change twice; the second, with nothing asked and the same track, is no change.
        if (start === null && !requested && this.picked[e.kind] && e.label === this.current[e.kind]) return;
        this.pending[e.kind] = null;
        this.requested[e.kind] = false;
        this.current[e.kind] = e.label;
        const first = !this.picked[e.kind];
        this.picked[e.kind] = true;
        // The player's own pick at start-up is not a change; one the viewer asked for is, even during start-up.
        if (first && !requested) return;
        const durationMs = start === null ? null : Math.max(0, e.t - start);
        this.switchCount += 1;
        if (durationMs !== null) this.maxSwitchMs = Math.max(this.maxSwitchMs ?? 0, durationMs);
        this.ctx.log({ kind: 'trackSwitch', t: e.t, trackKind: e.kind, label: e.label, durationMs });
        return;
      }
      case 'failed':
        this.failCount += 1;
        this.pending[e.kind] = null;
        this.requested[e.kind] = false;
        this.ctx.log({ kind: 'trackFailed', t: e.t, trackKind: e.kind, label: e.label, detail: e.detail });
        return;
    }
  }

  adBreak(e: AdBreakEvent): void {
    if (this.breaks.has(e.id) || this.periods.has(e.id)) return;
    if (e.source === 'period') {
      // A period start is an edge where content is often spliced, not a break with a length: only its start is kept.
      if (this.periods.size >= 200) this.periods.delete(this.periods.keys().next().value as string);
      this.periods.set(e.id, { start: e.start, duration: null });
      this.ctx.log({ kind: 'periodChange', t: e.t, start: e.start });
      return;
    }
    this.breaks.set(e.id, { start: e.start, duration: e.duration });
    this.ctx.log({ kind: 'adBreak', t: e.t, start: e.start, duration: e.duration, source: e.source });
  }

  /** A stall began at this media position: was it at an ad break's start or end? */
  stallAt(position: number): void {
    for (const b of [...this.breaks.values(), ...this.periods.values()]) {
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
