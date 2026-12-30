import { badgeFor, type PageReport } from './page-report';

/**
 * What SegVue does on one tab, as one record and one function.
 *
 * Every change to a tab's watch (the person asks, Chrome answers or takes a
 * grant back, the person stops or resumes, the page loads another address,
 * the tab closes, the page's watch reports) is an event passed to `step`,
 * which gives the next record and the steps the background must take. The
 * background is the only writer: it keeps the record in session storage
 * (so it outlives the service worker) and the popup only reads it.
 *
 * A network watch has an id, kept in the record. Every request, playlist
 * copy and page reading made under it carries that id, and whatever carries
 * another id (a late message, one from before the worker restarted, one
 * from a watch that ended) is left out where it arrives. So the popup and
 * the badge are worked out from the record and the last reading each time,
 * and nothing that was stored has to be cleared for them to be right.
 */

export const TAB_PREFIX = 'tab:';
export const tabKey = (tabId: number): string => `${TAB_PREFIX}${tabId}`;

/** An ask older than this is no longer the person's: a grant made later elsewhere doesn't start the watch. */
export const ASK_TTL_MS = 10 * 60_000;

export type NetState =
  /** The page's stream requests aren't watched; the popup offers the button. */
  | { s: 'none' }
  /** The person pressed the button and Chrome is asking (the popup may close meanwhile). */
  | { s: 'asking'; patterns: string[]; at: number }
  /** Chrome said no; the popup says so and offers the button again. */
  | { s: 'denied' }
  /** Watched from `since` (ms since 1970) on, under `id`, while Chrome grants `patterns`. */
  | { s: 'on'; id: string; patterns: string[]; since: number };

export interface TabRecord {
  /** 'off' once the person stopped the watch on this page, until they resume it or the page loads another address. */
  watch: 'on' | 'off';
  net: NetState;
  /** The document the page's watch runs in (Chrome's documentId), from its first report. */
  doc?: string;
}

export const FRESH: TabRecord = Object.freeze({ watch: 'on', net: Object.freeze({ s: 'none' }) }) as TabRecord;

export type TabEvent =
  | { e: 'ask'; patterns: string[] }
  /** The popup's word on Chrome's prompt; a yes is checked with Chrome before the watch starts. */
  | { e: 'answer'; granted: boolean }
  /** Chrome confirmed (permissions.contains) that these patterns are granted. */
  | { e: 'granted'; patterns: string[] }
  /** Chrome no longer grants the watch's sites, or the grant couldn't be checked. */
  | { e: 'lost' }
  | { e: 'stop' }
  | { e: 'resume' }
  /** A reading came from the page's watch, from this document. */
  | { e: 'report'; doc: string | undefined }
  /** The tab loads another page. */
  | { e: 'load' }
  | { e: 'closed' };

export type Effect =
  /** The network watch `id` ended: drop its requests and copies on their way, and tell the page's watch. */
  | { do: 'endNet'; id: string; doc?: string }
  /** Tell the page's watch to stop for good. */
  | { do: 'stopPage'; doc?: string }
  /** Ask Chrome whether the patterns are granted, then pass on `granted` or (no) the answer. */
  | { do: 'confirm'; patterns: string[] }
  /** The kept reading no longer applies. */
  | { do: 'dropReport' }
  /** Work the toolbar mark out again. */
  | { do: 'badge' };

export interface StepContext {
  now: number;
  newId(): string;
}

const strings = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.every((p) => typeof p === 'string');
const same = (a: readonly string[], b: readonly string[]): boolean => {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** A stored record; anything that doesn't read as one is a fresh tab, and a network part that doesn't read is not watched. */
export function parseRecord(raw: unknown): TabRecord {
  if (!raw || typeof raw !== 'object') return FRESH;
  const r = raw as Partial<TabRecord> & { net?: Partial<Record<string, unknown>> };
  const watch = r.watch === 'off' ? 'off' : 'on';
  const n = r.net;
  let net: NetState = { s: 'none' };
  if (n?.s === 'on' && typeof n.id === 'string' && strings(n.patterns) && typeof n.since === 'number') net = { s: 'on', id: n.id, patterns: n.patterns, since: n.since };
  else if (n?.s === 'asking' && strings(n.patterns) && typeof n.at === 'number') net = { s: 'asking', patterns: n.patterns, at: n.at };
  else if (n?.s === 'denied') net = { s: 'denied' };
  const doc = typeof r.doc === 'string' ? r.doc : undefined;
  return { watch, net, ...(doc ? { doc } : {}) };
}

/** The id of the tab's network watch, or null when its requests aren't watched. */
export function watchId(rec: TabRecord | null): string | null {
  return rec && rec.watch === 'on' && rec.net.s === 'on' ? rec.net.id : null;
}

/** What follows when a record that may hold a network watch gives it up. */
const ending = (rec: TabRecord): Effect[] => {
  const id = watchId(rec);
  return id !== null ? [{ do: 'endNet', id, ...(rec.doc ? { doc: rec.doc } : {}) }] : [];
};

/**
 * The next record (null: none kept, as for a fresh tab) and the steps to
 * take. An event that changes nothing gives back the same record object.
 */
export function step(stored: TabRecord | null, ev: TabEvent, ctx: StepContext): { rec: TabRecord | null; effects: Effect[] } {
  const rec = stored ?? FRESH;
  const keep = { rec: stored, effects: [] as Effect[] };
  switch (ev.e) {
    case 'ask':
      if (rec.watch === 'off' || rec.net.s === 'on' || !ev.patterns.length) return keep;
      return { rec: { ...rec, net: { s: 'asking', patterns: [...ev.patterns], at: ctx.now } }, effects: [] };
    case 'answer':
      if (rec.net.s !== 'asking') return keep;
      if (ev.granted) return { rec: stored, effects: [{ do: 'confirm', patterns: rec.net.patterns }] };
      return { rec: { ...rec, net: { s: 'denied' } }, effects: [] };
    case 'granted': {
      const net = rec.net;
      if (rec.watch === 'off' || net.s !== 'asking' || ctx.now - net.at > ASK_TTL_MS || !same(net.patterns, ev.patterns)) return keep;
      return { rec: { ...rec, net: { s: 'on', id: ctx.newId(), patterns: net.patterns, since: ctx.now } }, effects: [{ do: 'badge' }] };
    }
    case 'lost':
      if (rec.net.s !== 'on') return keep;
      return { rec: { ...rec, net: { s: 'none' } }, effects: [...ending(rec), { do: 'badge' }] };
    case 'stop':
      return {
        rec: { watch: 'off', net: { s: 'none' } },
        effects: [...ending(rec), { do: 'stopPage', ...(rec.doc ? { doc: rec.doc } : {}) }, { do: 'dropReport' }, { do: 'badge' }],
      };
    case 'resume':
      if (rec.watch === 'on') return keep;
      // A stopped tab has no network watch: resuming offers the button again.
      return { rec: { ...rec, watch: 'on', net: rec.net.s === 'on' ? { s: 'none' } : rec.net }, effects: [] };
    case 'report':
      if (rec.watch === 'off' || !ev.doc || ev.doc === rec.doc) return keep;
      return { rec: { ...rec, doc: ev.doc }, effects: [] };
    case 'load':
    case 'closed':
      if (!stored) return { rec: null, effects: [{ do: 'dropReport' }, { do: 'badge' }] };
      return { rec: null, effects: [...ending(rec), { do: 'dropReport' }, { do: 'badge' }] };
  }
}

/**
 * The reading to show for a tab: none while the person stopped the watch,
 * and its network part only when it belongs to the tab's network watch now.
 */
export function viewOf(rec: TabRecord | null, report: PageReport | null): PageReport | null {
  if (!report || rec?.watch === 'off') return null;
  const id = watchId(rec);
  const network = id !== null && report.network && report.network.watch === id ? report.network : null;
  return { ...report, network };
}

/** What the toolbar button shows for a tab. */
export function badgeOf(rec: TabRecord | null, report: PageReport | null): { text: string; color: string } {
  return badgeFor(viewOf(rec, report));
}

/** The network part of the popup: watched, offered (button) or refused by Chrome. */
export function netStatus(rec: TabRecord | null): 'on' | 'off' | 'denied' {
  const s = rec?.net.s;
  return s === 'on' ? 'on' : s === 'denied' ? 'denied' : 'off';
}

/**
 * What came of the person's last press of "Stop watching this page" in the
 * popup: kept by the background, held there but not saved in session
 * storage (it may not outlast the worker), or never delivered.
 */
export type StopResult = 'kept' | 'unsaved' | 'failed';

/**
 * What the popup's watch card shows. The stop's own answer decides first,
 * since a stop that wasn't saved leaves a record that doesn't say stopped
 * (none, or the old one): stopped with a warning and a way to save it
 * again; a stop that never arrived is no stop.
 */
export function cardMode(rec: TabRecord | null, stop: StopResult | null): 'watching' | 'stopped' | 'stopUnsaved' | 'stopFailed' {
  if (stop === 'unsaved') return 'stopUnsaved';
  if (rec?.watch === 'off') return 'stopped';
  return stop === 'failed' ? 'stopFailed' : 'watching';
}
