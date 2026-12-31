import { MAX_SEEDS, type NetRequest } from '@segvue/core';
import type { PageReport } from './page-report';

/**
 * The messages of the page watch, and the setting the background reads.
 *
 * The popup talks to the page's watch directly (tabs.sendMessage to the
 * tab's top frame). The page's watch talks to the background over one port
 * per document (PAGE_PORT): the port's life bounds everything the
 * background does for that page, and a network watch lives only as long as
 * the port it was started on.
 */

/** Local-storage key of the setting that lets the background fetch a watched page's playlists again. On unless turned off. */
export const REFETCH_KEY = 'refetchManifests';
export const parseRefetch = (raw: unknown): boolean => raw !== false;

/** The name of the page watch's port to the background. */
export const PAGE_PORT = 'segvue:page';

/** Popup → page's watch. */
export const NET_ASK = 'segvue:netAsk';
export const NET_ANSWER = 'segvue:netAnswer';
export const STOP_WATCH = 'segvue:stopWatch';
export const RESUME_WATCH = 'segvue:resumeWatch';
export const WATCH_STATUS = 'segvue:watchStatus';

/** A network watch as the page starts it: its id, the sites Chrome granted for it, and since when (ms since 1970). */
export interface NetWatch {
  id: string;
  patterns: string[];
  since: number;
  /** The playlists the page loaded before (loadedManifests), read again once the watch is committed. */
  seed?: string[];
}

export function isNetWatch(x: unknown): x is NetWatch {
  if (!x || typeof x !== 'object') return false;
  const n = x as Partial<NetWatch>;
  return (
    typeof n.id === 'string' &&
    Array.isArray(n.patterns) &&
    n.patterns.length > 0 &&
    n.patterns.every((p) => typeof p === 'string') &&
    typeof n.since === 'number' &&
    (n.seed === undefined || (Array.isArray(n.seed) && n.seed.length <= MAX_SEEDS && n.seed.every((u) => typeof u === 'string')))
  );
}

/**
 * Page → background, over the port.
 *
 * Starting a network watch is one transaction, in two phases: the page
 * begins it ('net'), the background checks Chrome and says it is ready
 * ('netReady') without doing anything yet, and the page commits it
 * ('netCommit') only if the person's ask still stands at that moment, or
 * aborts it ('netStop'). The background acts (passes requests on, fetches
 * copies) only for a committed watch. Every way the ask can end (a no, its
 * time running out, the person stopping, the page going) aborts the open
 * transaction, so an answer that comes late finds nothing to start.
 */
export type PageToHub =
  | { type: 'report'; report: PageReport }
  /** Begin starting this network watch: the background checks Chrome's grant for its sites. */
  | { type: 'net'; watch: NetWatch }
  /** The ask still stands: start the watch the background said it was ready for. */
  | { type: 'netCommit'; id: string }
  /** Abort the start, or end the watch if it runs. */
  | { type: 'netStop'; id: string };

/** Background → page, over the port. */
export type HubToPage =
  /** Chrome grants the sites: ready to start, waiting for the page to commit. */
  | { type: 'netReady'; id: string }
  /** Committed: the watch runs. */
  | { type: 'netOk'; id: string }
  /** The start ended without a watch (Chrome doesn't grant the sites, or the start can't be taken now). */
  | { type: 'netRefused'; id: string }
  /** Chrome no longer grants the watch's sites: the network watch ended (the port stays, for the video watch). */
  | { type: 'netEnded'; id: string }
  | { type: 'request'; watch: string; request: NetRequest }
  /** Chrome granted sites: a page still asking for them starts its network watch (the popup may have closed meanwhile). */
  | { type: 'granted' };

/** What the network part of the page's watch is doing. */
export type NetPhase = 'none' | 'asking' | 'denied' | 'starting' | 'on' | 'ended';

/** What the page's watch answers when the popup asks (WATCH_STATUS). */
export interface PageStatus {
  stopped: boolean;
  phase: NetPhase;
  net: NetWatch | null;
  /** When the last network watch ended without the person stopping it (ms since 1970). */
  endedAt: number | null;
  report: PageReport | null;
}

export function isPageStatus(x: unknown): x is PageStatus {
  if (!x || typeof x !== 'object') return false;
  const s = x as Partial<PageStatus>;
  return typeof s.stopped === 'boolean' && typeof s.phase === 'string' && (s.net === null || isNetWatch(s.net)) && (s.endedAt === null || typeof s.endedAt === 'number') && (s.report === null || (!!s.report && typeof s.report === 'object'));
}
