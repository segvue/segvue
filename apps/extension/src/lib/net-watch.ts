/**
 * The messages between the popup, the background and the page's watch, and
 * the setting the background reads. What each tab's watch is lives in its
 * record (tab-watch.ts), which only the background writes.
 */

/** Local-storage key of the setting that lets the background fetch a watched page's playlists again. On unless turned off. */
export const REFETCH_KEY = 'refetchManifests';
export const parseRefetch = (raw: unknown): boolean => raw !== false;

export const NET_WATCH_MESSAGE = 'segvue:netWatch';
/** Sent to the page's watch to stop it. */
export const STOP_WATCH = 'segvue:stopWatch';
/** Sent to the page's watch when a network watch ended (with its id): that network reading goes, the video watch stays. */
export const NET_ENDED = 'segvue:netEnded';
/** Asked of the page's watch as the background starts again: it answers true while it runs (a stopped one no longer listens). */
export const WATCH_PING = 'segvue:watchPing';

export type NetWatchMessage =
  | { type: typeof NET_WATCH_MESSAGE; op: 'ask'; tabId: number; patterns: string[] }
  | { type: typeof NET_WATCH_MESSAGE; op: 'answer'; tabId: number; granted: boolean }
  | { type: typeof NET_WATCH_MESSAGE; op: 'stop'; tabId: number }
  | { type: typeof NET_WATCH_MESSAGE; op: 'resume'; tabId: number };

export function isNetWatchMessage(m: unknown): m is NetWatchMessage {
  if (!m || typeof m !== 'object') return false;
  const x = m as Partial<NetWatchMessage> & { patterns?: unknown; granted?: unknown };
  if (x.type !== NET_WATCH_MESSAGE || typeof x.tabId !== 'number') return false;
  if (x.op === 'ask') return Array.isArray(x.patterns) && x.patterns.every((p) => typeof p === 'string');
  if (x.op === 'answer') return typeof x.granted === 'boolean';
  return x.op === 'stop' || x.op === 'resume';
}
