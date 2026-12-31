import type { Observed } from './types';

/**
 * An observation window as it accumulates, in wall-clock ms (since 1970): the earliest start and the latest end seen.
 * Widening is a join (commutative, associative, idempotent), so the window doesn't depend on the order things arrive
 * in: requests made side by side finish in any order, and the one that began first may arrive last.
 */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** `span` widened to take in something observed from `start` to `end`. */
export function widen(span: Span | null, start: number, end: number): Span {
  const last = Math.max(start, end);
  return span === null ? { start, end: last } : { start: Math.min(span.start, start), end: Math.max(span.end, last) };
}

/** A span as a reading's window. */
export function observedOf(span: Span | null): Observed | null {
  return span === null ? null : { startedAt: span.start, spanMs: span.end - span.start };
}

/**
 * The time from the earliest start to the latest end of the windows whose start is known, gaps between them included;
 * null when no window's start is known. A window with no start says how long, not when, so it can't be placed here.
 */
export function elapsedOf(windows: ReadonlyArray<Observed | null>): { startedAt: number; elapsedMs: number } | null {
  let first = Infinity;
  let last = -Infinity;
  for (const w of windows) {
    if (w === null || w.startedAt === null) continue;
    first = Math.min(first, w.startedAt);
    last = Math.max(last, w.startedAt + w.spanMs);
  }
  return first === Infinity ? null : { startedAt: first, elapsedMs: last - first };
}
