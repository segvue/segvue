import { typicalSegmentDuration, type DashManifest, type DashRepresentation } from './dash-mpd';

/** The segments one adaptation set of a live MPD lists, as numbers that follow on from one MPD load to the next. */
export interface DashLiveWindow {
  /** Period start and adaptation set, so a new period isn't taken for a restart. */
  key: string;
  first: number;
  last: number;
  /** Typical segment length in seconds. */
  segmentDuration: number | null;
}

/**
 * The window of each adaptation set of the newest period of a live MPD, for
 * LiveTracker. `$Number$` templates and SegmentList give segment numbers; a
 * `$Time$` timeline gives start times, which `numbering` turns into numbers
 * that stay with each segment from one load to the next.
 * Templates without a timeline are worked out from the clock, so the MPD
 * itself never changes and there is nothing to follow.
 */
export function dashLiveWindows(mpd: DashManifest, numbering: DashTimeNumbering = new DashTimeNumbering(), scope = ''): DashLiveWindow[] {
  if (mpd.type !== 'dynamic') return [];
  const newest = Math.max(...mpd.representations.map((r) => r.periodStart));
  const out: DashLiveWindow[] = [];
  const seen = new Set<string>();
  for (const rep of mpd.representations) {
    if (rep.periodStart !== newest || seen.has(rep.group)) continue;
    const duration = typicalSegmentDuration(rep);
    const key = `dash:${rep.periodStart}:${rep.contentType}:${rep.group.slice(rep.group.indexOf(':') + 1)}`;
    const lastEntry = rep.timeline[rep.timeline.length - 1];
    if (rep.timelineCount > 0 && lastEntry && rep.timelineStart !== null) {
      if (rep.media && /\$Number(%0\d+d)?\$/.test(rep.media)) {
        out.push({ key, first: rep.startNumber, last: rep.startNumber + rep.timelineCount - 1, segmentDuration: duration });
      } else {
        if (!duration) continue;
        const span = numbering.number(`${scope}${key}`, rep, duration);
        if (!span) continue;
        out.push({ key, ...span, segmentDuration: duration });
      }
    } else if (rep.list && rep.list.segments.length > 0) {
      out.push({ key, first: rep.startNumber, last: rep.startNumber + rep.list.segments.length - 1, segmentDuration: duration });
    } else continue;
    seen.add(rep.group);
  }
  return out;
}

const MAX_NUMBERED = 64;

/**
 * Numbers the segments of `$Time$` timelines across MPD loads. A segment
 * listed in two loads keeps its number, found by its start time, so segments
 * of mixed lengths never make the numbers go back. Only a timeline that
 * starts again before the newest segment seen reads as a restart.
 */
export class DashTimeNumbering {
  /** The newest segment of the last load of each timeline, with its number. */
  private readonly newest = new Map<string, { t: number; d: number; n: number; first: number }>();

  number(key: string, rep: DashRepresentation, duration: number): { first: number; last: number } | null {
    const entries = rep.timeline;
    const end = entries[entries.length - 1];
    if (!end || rep.timelineStart === null) return null;
    const total = rep.timelineCount;
    const prev = this.newest.get(key);
    let last: number;
    if (!prev) {
      // A first load: count in typical segment lengths from time zero, which reads naturally in the log.
      last = Math.round(end.t / (duration * rep.timescale));
    } else if (end.t + end.d <= prev.t) {
      // The newest segment now ends before the one seen last time started: the timeline started again.
      last = prev.first - 1;
    } else {
      // Number from the newest kept segment that started no later than the one seen last time.
      let at = -1;
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if ((entries[i] as { t: number }).t <= prev.t) {
          at = i;
          break;
        }
      }
      if (at >= 0) last = prev.n + (entries.length - 1 - at);
      else {
        // Every kept segment is newer: estimate the ones between from the gap.
        const first = entries[0] as { t: number; d: number };
        const between = Math.max(0, Math.round((first.t - (prev.t + prev.d)) / (prev.d || first.d)));
        last = prev.n + 1 + between + (entries.length - 1);
      }
    }
    const first = last - (total - 1);
    if (!this.newest.has(key) && this.newest.size >= MAX_NUMBERED) this.newest.delete(this.newest.keys().next().value as string);
    this.newest.set(key, { t: end.t, d: end.d, n: last, first });
    return { first, last };
  }
}
