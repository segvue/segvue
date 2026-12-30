import type { NetRequest } from '@segvue/core';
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
}

export function isNetWatch(x: unknown): x is NetWatch {
  if (!x || typeof x !== 'object') return false;
  const n = x as Partial<NetWatch>;
  return typeof n.id === 'string' && Array.isArray(n.patterns) && n.patterns.length > 0 && n.patterns.every((p) => typeof p === 'string') && typeof n.since === 'number';
}

/** Page → background, over the port. */
export type PageToHub =
  | { type: 'report'; report: PageReport }
  /** Start this network watch (the person asked; Chrome is checked first). */
  | { type: 'net'; watch: NetWatch }
  /** The page gave the network watch up (it waited too long for an answer). */
  | { type: 'netStop'; id: string }
  /** Keeps the background running while the network is watched (an open port alone doesn't). */
  | { type: 'beat' };

/** Background → page, over the port. */
export type HubToPage =
  | { type: 'netOk'; id: string }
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
