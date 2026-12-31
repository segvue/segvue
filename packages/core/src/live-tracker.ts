/**
 * How a live playlist moves from one load to the next: its newest segment
 * stops changing (stalled), segments leave the window before a load sees them
 * (skipped), or the numbering starts again (reset). Works on media sequence
 * numbers, so it needs no clock of the server's. Loads made side by side may
 * arrive in any order: a load that began before the newest one seen of the
 * same playlist is out of date and is dropped, so it can't read as a reset or
 * a stall.
 */

/** A playlist whose newest segment stays the same this many target durations is stalled. */
export const STALL_FACTOR = 1.5;
/** Loads further apart than this many target durations aren't checked for skipped segments: the player wasn't watching that playlist. */
const WATCH_FACTOR = 3;
const MAX_PLAYLISTS = 50;

export type LiveChange =
  | { kind: 'playlistStalled'; t: number; stalledMs: number; sequence: number }
  | { kind: 'playlistSkipped'; t: number; from: number; to: number; count: number }
  | { kind: 'playlistReset'; t: number; from: number; to: number };

export interface LiveFigures {
  /** Times a playlist's newest segment stayed the same past STALL_FACTOR target durations. */
  playlistStallCount: number;
  /** Longest time a live playlist went without a new segment, ms; null before two loads of one playlist. */
  maxNoNewSegmentMs: number | null;
  /** Segments that left a playlist's window between two loads close together. */
  playlistSkippedSegments: number;
  /** Times the media sequence went backwards. */
  playlistResetCount: number;
}

interface Seen {
  first: number;
  last: number;
  t: number;
  /** When the newest segment last changed. */
  changedAt: number;
  reported: boolean;
}

export class LiveTracker {
  private lists = new Map<string, Seen>();
  private stalls = 0;
  private maxNoNew: number | null = null;
  private skipped = 0;
  private resets = 0;

  /**
   * One load of a live playlist, begun at `t` (ms, any fixed origin): `first`
   * is its media sequence, `last` the sequence of its newest segment,
   * `targetDuration` in seconds.
   */
  observe(t: number, key: string, first: number, last: number, targetDuration: number | null): LiveChange[] {
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return [];
    const prev = this.lists.get(key);
    if (prev && t < prev.t) return [];
    const target = targetDuration !== null && targetDuration > 0 ? targetDuration * 1000 : null;
    const out: LiveChange[] = [];
    if (!prev) {
      if (this.lists.size >= MAX_PLAYLISTS) this.lists.delete(this.lists.keys().next().value as string);
      this.lists.set(key, { first, last, t, changedAt: t, reported: false });
      return out;
    }
    const sinceChange = t - prev.changedAt;
    if (last < prev.last && first < prev.first) {
      this.resets += 1;
      out.push({ kind: 'playlistReset', t, from: prev.last, to: last });
      this.lists.set(key, { first, last, t, changedAt: t, reported: false });
      return out;
    }
    if (last <= prev.last) {
      this.maxNoNew = Math.max(this.maxNoNew ?? 0, sinceChange);
      let reported = prev.reported;
      if (target !== null && sinceChange > target * STALL_FACTOR && !reported) {
        this.stalls += 1;
        reported = true;
        out.push({ kind: 'playlistStalled', t, stalledMs: sinceChange, sequence: prev.last });
      }
      this.lists.set(key, { ...prev, first, t, reported });
      return out;
    }
    this.maxNoNew = Math.max(this.maxNoNew ?? 0, sinceChange);
    const watching = target === null || t - prev.t <= target * WATCH_FACTOR;
    if (watching && first > prev.last + 1) {
      const count = first - prev.last - 1;
      this.skipped += count;
      out.push({ kind: 'playlistSkipped', t, from: prev.last + 1, to: first - 1, count });
    }
    this.lists.set(key, { first, last, t, changedAt: t, reported: false });
    return out;
  }

  figures(): LiveFigures {
    return { playlistStallCount: this.stalls, maxNoNewSegmentMs: this.maxNoNew, playlistSkippedSegments: this.skipped, playlistResetCount: this.resets };
  }
}
