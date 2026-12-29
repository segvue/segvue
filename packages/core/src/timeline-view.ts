import { toCsv, type ExportFile } from './export';
import { sameSegment } from './attempt';
import { classifyAbandoned, type ResponseClass } from './response';
import { cutAddress } from './sanitize';
import type { LogEntry, TimelineEntry, TimelineStall } from './types';

/** Something on the timeline worth a look, at a media position in seconds. */
export type TimelineProblem =
  | { kind: 'failed' | 'aborted' | 'tooEarly'; at: number; entry: TimelineEntry; minor?: true }
  | { kind: 'gap'; at: number; length: number; entry: TimelineEntry }
  | { kind: 'stall'; at: number; stall: TimelineStall; minor?: true };

/** What a timeline entry's answer means, from the same status table as the panel's requests. */
export function entryAnswer(e: Pick<TimelineEntry, 'status' | 'httpStatus'>): ResponseClass {
  return e.status === 'ok' ? 'media' : classifyAbandoned(e.status, e.httpStatus);
}

/**
 * Failed and abandoned requests, holes between segments and stalls, in media
 * order. An attempt a retry brought is listed as minor. With `tinyStalls` (the session-wide rule in diagnosis.ts: at most two
 * stalls, under 250 ms in all) the stalls stay listed, with their own length,
 * but as minor, so the count on the timeline says what the notes say.
 */
export function timelineProblems(entries: readonly TimelineEntry[], stalls: readonly TimelineStall[], opts: { tinyStalls?: boolean } = {}): TimelineProblem[] {
  const out: TimelineProblem[] = [];
  for (const e of entries) {
    // A failed or abandoned attempt that a retry brought after all stays listed, as minor, as the error count leaves it out.
    if (e.status !== 'ok') out.push({ kind: entryAnswer(e) === 'tooEarly' ? 'tooEarly' : e.status, at: e.start, entry: e, ...(recoveredBy(e, entries) ? { minor: true as const } : {}) });
    if (e.gapBefore !== null) out.push({ kind: 'gap', at: e.start - e.gapBefore, length: e.gapBefore, entry: e });
  }
  for (const s of stalls) out.push({ kind: 'stall', at: s.position, stall: s, ...(opts.tinyStalls ? { minor: true as const } : {}) });
  return out.sort((a, b) => a.at - b.at);
}

/** Problems that count: a minor one (a stall too short to notice, a retry that worked) is still listed, but not counted. */
export const problemCount = (problems: readonly TimelineProblem[]): number => problems.filter((p) => !('minor' in p && p.minor)).length;

/** Problems that count between two media positions (seconds): the same rule as the session's count, so a range never shows more. */
export const problemCountBetween = (problems: readonly TimelineProblem[], from: number, to: number): number =>
  problemCount(problems.filter((p) => p.at >= from && p.at <= to));

/**
 * The later attempt that brought a failed or abandoned segment after all, if
 * the player's own segment number, position and part flag tie them (the
 * same rule as the error count, in attempt.ts); null when nothing does. Attempts stay as they are: this only says how the segment ended.
 */
export function recoveredBy(entry: TimelineEntry, entries: readonly TimelineEntry[]): TimelineEntry | null {
  if (entry.status === 'ok') return null;
  for (const x of entries) if (x !== entry && x.status === 'ok' && x.t >= entry.t && sameSegment(x, entry)) return x;
  return null;
}

/** How far apart, in ms, a log line and the failed attempt it reports may sit (as metrics/playback.ts ties an error report to its download). */
const SAME_REPORT_MS = 1000;

/**
 * The ids of log lines that report a failed or abandoned attempt a retry
 * brought after all, by the same rule as the error count and the timeline:
 * an error report with the attempt's address close in time, or the
 * abandoned-download line of that attempt. The log itself stays as it was
 * recorded (and exported); this only says how to show those lines.
 */
export function recoveredLogIds(log: readonly LogEntry[], entries: readonly TimelineEntry[]): Set<number> {
  const out = new Set<number>();
  const recovered = entries.filter((e) => e.status !== 'ok' && recoveredBy(e, entries) !== null);
  if (recovered.length === 0) return out;
  for (const l of log) {
    if (l.kind === 'error' && !l.fatal && l.url) {
      if (recovered.some((e) => e.url === l.url && Math.abs(e.t - l.t) <= SAME_REPORT_MS)) out.add(l.id);
    } else if (l.kind === 'abandoned') {
      if (recovered.some((e) => e.kind === l.mediaKind && e.status === l.reason && Math.abs(e.t - l.t) < 1)) out.add(l.id);
    }
  }
  return out;
}

const round = (x: number | null, digits = 3) => (x === null ? null : Math.round(x * 10 ** digits) / 10 ** digits);

/**
 * CSV of the timeline entries between two media positions (seconds). Addresses
 * lose their query and fragment, where tokens sit, unless `fullUrls` is set.
 */
export function timelineCsv(entries: readonly TimelineEntry[], from: number, to: number, fullUrls = false): ExportFile {
  const rows = entries
    .filter((e) => e.start + e.duration > from && e.start < to)
    .sort((a, b) => a.start - b.start || a.t - b.t)
    .map((e) => [
      round(e.start),
      round(e.duration),
      e.kind,
      e.level,
      e.sn,
      e.status,
      e.httpStatus,
      e.bytes,
      round(e.ttfbMs, 1),
      round(e.downloadMs, 1),
      round(e.gapBefore),
      round(e.t, 1),
      e.url === null ? '' : fullUrls ? e.url : cutAddress(e.url),
    ]);
  return {
    kind: 'segmentsCsv',
    mime: 'text/csv',
    suffix: 'timeline.csv',
    text: toCsv(['start_s', 'duration_s', 'kind', 'level', 'sn', 'status', 'http_status', 'bytes', 'ttfb_ms', 'download_ms', 'gap_before_s', 't_ms', 'url'], rows),
  };
}
