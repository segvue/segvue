import type { Summary } from '../types';
import type { MetricContext } from './context';

/** A live playlist reload this many target durations late is logged. */
const LATE_FACTOR = 1.5;

/** How regularly live playlists reload. */
export class PlaylistCollector {
  private loads = new Map<string, number>();
  private lateCount = 0;
  private maxGapMs: number | null = null;

  constructor(private readonly ctx: MetricContext) {}

  loaded(t: number, key: string, live: boolean, targetDuration: number | null): void {
    const previous = this.loads.get(key);
    this.loads.set(key, t);
    if (!live || previous === undefined || targetDuration === null || targetDuration <= 0) return;
    const gapMs = t - previous;
    this.maxGapMs = Math.max(this.maxGapMs ?? 0, gapMs);
    const targetMs = targetDuration * 1000;
    if (gapMs > targetMs * LATE_FACTOR) {
      this.lateCount += 1;
      this.ctx.log({ kind: 'playlistLate', t, gapMs, targetMs });
    }
  }

  figures(): Pick<Summary, 'playlistLateCount' | 'maxPlaylistGapMs'> {
    return { playlistLateCount: this.lateCount, maxPlaylistGapMs: this.maxGapMs };
  }
}
