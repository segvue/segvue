/**
 * When two download attempts are one segment: the one rule the summary's
 * error count (metrics/playback.ts) and the timeline (timeline-view.ts) both
 * use to tie a retry to the attempt before it.
 */

/** What the player says about an attempt: its kind, number, media position and whether it is a Low-Latency HLS part. */
export interface SegmentAttempt {
  kind: string;
  sn?: number | null;
  start?: number | null;
  part?: boolean;
}

/** Seconds two attempts with the same segment number may sit apart (the player can shift a segment's start a little between playlist reloads). */
export const SAME_NUMBER_S = 1;
/** Seconds two attempts may sit apart when there is no number to go by, and for parts, which share their segment's number. */
export const SAME_POSITION_S = 0.05;

const finite = (x: number | null | undefined): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/**
 * Same kind, both a part or both not, and the same number at nearly the same
 * position, or with no number on either the same position. An attempt
 * without a position never matches: nothing ties it to another.
 */
export function sameSegment(a: SegmentAttempt, b: SegmentAttempt): boolean {
  if (a.kind !== b.kind || (a.part === true) !== (b.part === true)) return false;
  const as = finite(a.start);
  const bs = finite(b.start);
  if (as === null || bs === null) return false;
  const an = finite(a.sn);
  const bn = finite(b.sn);
  const apart = Math.abs(as - bs);
  if (an !== null && bn !== null) return an === bn && apart < (a.part === true ? SAME_POSITION_S : SAME_NUMBER_S);
  return an === null && bn === null && apart < SAME_POSITION_S;
}

/** Whether an attempt can be tied to another at all. */
export const canTie = (a: SegmentAttempt): boolean => finite(a.start) !== null;
