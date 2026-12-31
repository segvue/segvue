import { MAX_SEEDS, type NetRequest, type NetworkView, type PlayerView } from '@segvue/core';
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
/** The popup asks the page's watch for a report to share (core ShareReport), on the person's press of Copy report. */
export const PAGE_REPORT = 'segvue:pageReport';

/**
 * The port a page session view (page-session.html, opened from the popup) connects to the page's watch with
 * (tabs.connect to the top frame). The watch sends the views of its core Session while the port is open; the view
 * page holds nothing but what came over it.
 */
export const SESSION_PORT = 'segvue:session';

export type SessionToViewer =
  /** The page being watched (no query), whether a video and a network watch are being read, and since when (wall clock) the video. */
  | { type: 'page'; page: string; video: boolean; network: boolean; startedAt: number | null }
  | { type: 'view'; view: PlayerView }
  | { type: 'net'; view: NetworkView }
  /** The watch stopped (the person stopped it, or the page went away): nothing more comes. */
  | { type: 'ended' };

/**
 * What crosses each boundary of the network watch, and what each side may
 * keep (EVALUATION 40). Three shapes, each made only by its own function:
 *
 * - StartOrder: what the page sends to begin a start. One-time: its seed
 *   (addresses the page loaded, signed ones too) is read once at the commit
 *   and kept nowhere after.
 * - NetWatch: what both sides keep of a watch, and what the popup is shown:
 *   its id, the sites Chrome granted for it, and since when. Nothing else.
 */
export interface StartOrder {
  id: string;
  patterns: string[];
  /** ms since 1970. */
  since: number;
  /** The playlists the page loaded before on the watch's sites (loadedManifests), read again once committed. */
  seed: string[];
}

/** A network watch as either side keeps it, and as the popup is shown it. */
export interface NetWatch {
  id: string;
  patterns: string[];
  since: number;
}

/** The only fields a kept or shown watch has. */
export const KEPT_WATCH_FIELDS: readonly (keyof NetWatch)[] = ['id', 'patterns', 'since'];

/** The kept watch of a start order or of another kept watch: a copy of its kept fields, and nothing else of it. */
export function keptWatch(x: { id: string; patterns: readonly string[]; since: number }): NetWatch {
  return { id: x.id, patterns: [...x.patterns], since: x.since };
}

const isPatterns = (p: unknown): p is string[] => Array.isArray(p) && p.length > 0 && p.every((x) => typeof x === 'string');

export function isNetWatch(x: unknown): x is NetWatch {
  if (!x || typeof x !== 'object') return false;
  const n = x as Partial<NetWatch>;
  return typeof n.id === 'string' && isPatterns(n.patterns) && typeof n.since === 'number';
}

export function isStartOrder(x: unknown): x is StartOrder {
  if (!isNetWatch(x)) return false;
  const seed = (x as Partial<StartOrder>).seed;
  return Array.isArray(seed) && seed.length <= MAX_SEEDS && seed.every((u) => typeof u === 'string');
}

/**
 * What a port's work holds while a watch starts and runs: who owns each, how
 * many it may hold, and when it goes. The code takes its limits from here,
 * and the tests check every kind against it.
 */
export const RESOURCES = {
  /** Chrome's permission checks: the start's, the commit's again after a revoke, and a revoke's. */
  check: { owner: 'port', limit: 4, until: 'Chrome answers' },
  /** The tab's requests on their way, noted for a start or a watch. */
  tracked: { owner: 'start or watch', limit: null, until: 'it ends' },
  /** Requests a start keeps until its commit passes them on. */
  held: { owner: 'start', limit: 200, until: 'its commit passes them on, or it ends' },
  /** Addresses the page loaded before, read again at the commit. */
  seed: { owner: 'start', limit: MAX_SEEDS, until: 'its commit reads them, or it ends' },
  /** Copies of playlists being fetched or waiting. */
  copy: { owner: 'watch', limit: null, until: 'it ends' },
} as const;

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
  | { type: 'net'; order: StartOrder }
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
