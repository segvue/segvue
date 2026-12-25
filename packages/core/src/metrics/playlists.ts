import type { Summary } from '../types';
import type { MetricContext } from './context';
import { LiveTracker } from '../live-tracker';

/** A live playlist reload this many target durations late is logged. */
const LATE_FACTOR = 1.5;

/** How regularly live playlists reload. */
export class PlaylistCollector {
  private loads = new Map<string, number>();
  private lateCount = 0;
  private maxGapMs: number | null = null;
  private partTarget: number | null = null;
  private lowLatencyMode: boolean | null = null;
  private live = new LiveTracker();

  constructor(private readonly ctx: MetricContext) {}

  /** What the player says about Low-Latency HLS with each playlist load. */
  lowLatency(partTarget: number | null | undefined, mode: boolean | undefined): void {
    if (partTarget != null && partTarget > 0) this.partTarget = partTarget;
    if (mode !== undefined) this.lowLatencyMode = mode;
  }

  /**
   * One load of a live playlist or MPD. `reloadEvery` is how often it should
   * reload, seconds, when that isn't `targetDuration` (a DASH MPD's
   * minimumUpdatePeriod); null leaves the load out of the lateness check.
   */
  loaded(t: number, key: string, live: boolean, targetDuration: number | null, firstSequence?: number | null, lastSequence?: number | null, reloadEvery?: number | null): void {
    const previous = this.loads.get(key);
    this.loads.set(key, t);
    if (live && firstSequence != null && lastSequence != null) {
      for (const change of this.live.observe(t, key, firstSequence, lastSequence, targetDuration)) this.ctx.log(change);
    }
    const every = reloadEvery === undefined ? targetDuration : reloadEvery;
    if (!live || previous === undefined || every === null || every <= 0) return;
    const gapMs = t - previous;
    this.maxGapMs = Math.max(this.maxGapMs ?? 0, gapMs);
    const targetMs = every * 1000;
    if (gapMs > targetMs * LATE_FACTOR) {
      this.lateCount += 1;
      this.ctx.log({ kind: 'playlistLate', t, gapMs, targetMs });
    }
  }

  figures(): Pick<Summary, 'playlistLateCount' | 'maxPlaylistGapMs' | 'partTarget' | 'lowLatencyMode' | 'playlistStallCount' | 'maxNoNewSegmentMs' | 'playlistSkippedSegments' | 'playlistResetCount'> {
    return { playlistLateCount: this.lateCount, maxPlaylistGapMs: this.maxGapMs, partTarget: this.partTarget, lowLatencyMode: this.lowLatencyMode, ...this.live.figures() };
  }
}
