/**
 * The messages between the popup, the background and the page's watch, and
 * the setting the background reads. The page's watch is the authority on
 * what it watches (tab-watch.ts); the background keeps a copy in memory.
 */

/** Local-storage key of the setting that lets the background fetch a watched page's playlists again. On unless turned off. */
export const REFETCH_KEY = 'refetchManifests';
export const parseRefetch = (raw: unknown): boolean => raw !== false;

export const NET_WATCH_MESSAGE = 'segvue:netWatch';
/**
 * Messages to the page's watch, which answers each: stop (it stops for good
 * on this page until resumed, and drops its network watch), resume, take a
 * network watch, end one, and say what it holds.
 */
export const STOP_WATCH = 'segvue:stopWatch';
export const RESUME_WATCH = 'segvue:resumeWatch';
export const NET_START = 'segvue:netStart';
/** A network watch ended (with its id): that network reading goes, the video watch stays. */
export const NET_ENDED = 'segvue:netEnded';
export const WATCH_STATUS = 'segvue:watchStatus';

export type NetWatchMessage =
  | { type: typeof NET_WATCH_MESSAGE; op: 'ask'; tabId: number; patterns: string[] }
  | { type: typeof NET_WATCH_MESSAGE; op: 'answer'; tabId: number; granted: boolean }
  | { type: typeof NET_WATCH_MESSAGE; op: 'stop'; tabId: number }
  | { type: typeof NET_WATCH_MESSAGE; op: 'resume'; tabId: number }
  | { type: typeof NET_WATCH_MESSAGE; op: 'status'; tabId: number };

export function isNetWatchMessage(m: unknown): m is NetWatchMessage {
  if (!m || typeof m !== 'object') return false;
  const x = m as Partial<NetWatchMessage> & { patterns?: unknown; granted?: unknown };
  if (x.type !== NET_WATCH_MESSAGE || typeof x.tabId !== 'number') return false;
  if (x.op === 'ask') return Array.isArray(x.patterns) && x.patterns.every((p) => typeof p === 'string');
  if (x.op === 'answer') return typeof x.granted === 'boolean';
  return x.op === 'stop' || x.op === 'resume' || x.op === 'status';
}
