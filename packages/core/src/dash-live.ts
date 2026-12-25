import { typicalSegmentDuration, type DashManifest } from './dash-mpd';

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
 * `$Time$` timeline gives start times, counted here in typical segment lengths.
 * Templates without a timeline are worked out from the clock, so the MPD
 * itself never changes and there is nothing to follow.
 */
export function dashLiveWindows(mpd: DashManifest): DashLiveWindow[] {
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
        const unit = duration * rep.timescale;
        out.push({ key, first: Math.round(rep.timelineStart / unit), last: Math.round(lastEntry.t / unit), segmentDuration: duration });
      }
    } else if (rep.list && rep.list.segments.length > 0) {
      out.push({ key, first: rep.startNumber, last: rep.startNumber + rep.list.segments.length - 1, segmentDuration: duration });
    } else continue;
    seen.add(rep.group);
  }
  return out;
}
