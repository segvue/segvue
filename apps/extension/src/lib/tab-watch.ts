import { badgeFor, type PageReport } from './page-report';

/**
 * Whether SegVue watches a tab's page, and who says so.
 *
 * The page's own watch (page-watch.js, in the page's isolated world) is the
 * authority: it lives exactly as long as the page's document, it alone knows
 * whether the person stopped it, and a network watch exists only once it has
 * taken the watch's id. The background keeps a copy in memory, never in
 * storage: when its service worker starts again it asks each tab's page what
 * it holds, and a page that doesn't answer, or answers with sites Chrome no
 * longer grants, has no network watch. Every way this can go wrong leaves a
 * tab less watched, never more.
 *
 * Every change in the background's copy is an event passed to `step`, which
 * gives the next state and the steps the background must take.
 */

/**
 * Session-storage key of the one thing kept outside the page: the id of the
 * tab's network watch while it is valid (no address, no sites, no reading).
 * Written before the page is handed the watch, removed when it ends; as the
 * service worker starts again, a page's network watch goes on only when its
 * id is the one kept here.
 */
export const LIVE_PREFIX = 'netWatch:';
export const liveKey = (tabId: number): string => `${LIVE_PREFIX}${tabId}`;

/** An ask older than this is no longer the person's: a grant made later elsewhere doesn't start the watch. */
export const ASK_TTL_MS = 10 * 60_000;

/** A network watch as the page holds it: its id, the sites Chrome granted for it, and since when (ms since 1970). */
export interface NetWatch {
  id: string;
  patterns: string[];
  since: number;
}

export type NetState =
  /** The page's stream requests aren't watched; the popup offers the button. */
  | { s: 'none' }
  /** The person pressed the button and Chrome is asking (the popup may close meanwhile). */
  | { s: 'asking'; patterns: string[]; at: number }
  /** Chrome said no; the popup says so and offers the button again. */
  | { s: 'denied' }
  /** Chrome granted the sites; the page hasn't yet taken the watch's id. Nothing is passed on yet. */
  | ({ s: 'starting' } & NetWatch)
  /** The page holds the watch: its stream requests go to it. */
  | ({ s: 'on' } & NetWatch);

/** The background's copy of one tab. */
export interface TabState {
  net: NetState;
  /** The document the page's watch runs in (Chrome's documentId), from its reports. */
  doc?: string;
}

export const FRESH: TabState = Object.freeze({ net: Object.freeze({ s: 'none' }) }) as TabState;

export type TabEvent =
  | { e: 'ask'; patterns: string[] }
  /** The popup's word on Chrome's prompt; a yes is checked with Chrome before anything starts. */
  | { e: 'answer'; granted: boolean }
  /** Chrome confirmed (permissions.contains) that these patterns are granted: the page is asked to take a new watch. */
  | { e: 'granted'; patterns: string[] }
  /** The page answered whether it took watch `id`. */
  | { e: 'taken'; id: string; ok: boolean }
  /** As the service worker starts again: the page says it holds this watch, and Chrome still grants its sites. */
  | { e: 'adopt'; watch: NetWatch }
  /** Chrome no longer grants the watch's sites, or the grant couldn't be checked. */
  | { e: 'lost' }
  /** The person stopped the watch on this page (the page itself is told and answers). */
  | { e: 'stop' }
  /** A reading came from the page's watch, from this document. */
  | { e: 'report'; doc: string | undefined }
  /** The tab loads another page, or closes. */
  | { e: 'load' }
  | { e: 'closed' };

export type Effect =
  /** The network watch `id` ended: drop its requests and copies on their way, and tell the page. */
  | { do: 'endNet'; id: string; doc?: string }
  /** Hand the page a new network watch; it answers whether it took it (`taken`). */
  | ({ do: 'startNet'; doc?: string } & NetWatch)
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

const same = (a: readonly string[], b: readonly string[]): boolean => {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** The id of the tab's network watch, or null when its requests aren't watched. */
export function watchId(state: TabState | null): string | null {
  return state && state.net.s === 'on' ? state.net.id : null;
}

/** Whether something read as a network watch from a page is one. */
export function isNetWatch(x: unknown): x is NetWatch {
  if (!x || typeof x !== 'object') return false;
  const n = x as Partial<NetWatch>;
  return typeof n.id === 'string' && Array.isArray(n.patterns) && n.patterns.length > 0 && n.patterns.every((p) => typeof p === 'string') && typeof n.since === 'number';
}

const docOf = (state: TabState): { doc?: string } => (state.doc ? { doc: state.doc } : {});

/** What follows when a state that may hold a network watch gives it up (one the page is still being asked to take, too). */
const ending = (state: TabState): Effect[] => (state.net.s === 'on' || state.net.s === 'starting' ? [{ do: 'endNet', id: state.net.id, ...docOf(state) }] : []);

/**
 * The next state (null: none kept, as for a fresh tab) and the steps to
 * take. An event that changes nothing gives back the same state object.
 */
export function step(stored: TabState | null, ev: TabEvent, ctx: StepContext): { state: TabState | null; effects: Effect[] } {
  const state = stored ?? FRESH;
  const keep = { state: stored, effects: [] as Effect[] };
  const net = state.net;
  switch (ev.e) {
    case 'ask':
      if (net.s === 'on' || net.s === 'starting' || !ev.patterns.length) return keep;
      return { state: { ...state, net: { s: 'asking', patterns: [...ev.patterns], at: ctx.now } }, effects: [] };
    case 'answer':
      if (net.s !== 'asking') return keep;
      if (ev.granted) return { state: stored, effects: [{ do: 'confirm', patterns: net.patterns }] };
      return { state: { ...state, net: { s: 'denied' } }, effects: [] };
    case 'granted': {
      if (net.s !== 'asking' || ctx.now - net.at > ASK_TTL_MS || !same(net.patterns, ev.patterns)) return keep;
      const watch: NetWatch = { id: ctx.newId(), patterns: net.patterns, since: ctx.now };
      return { state: { ...state, net: { s: 'starting', ...watch } }, effects: [{ do: 'startNet', ...watch, ...docOf(state) }] };
    }
    case 'taken':
      if (net.s !== 'starting' || net.id !== ev.id) return keep;
      if (!ev.ok) return { state: { ...state, net: { s: 'none' } }, effects: [] };
      return { state: { ...state, net: { ...net, s: 'on' } }, effects: [{ do: 'badge' }] };
    case 'adopt':
      if (net.s === 'on' || net.s === 'starting') return keep;
      return { state: { ...state, net: { s: 'on', ...ev.watch } }, effects: [{ do: 'badge' }] };
    case 'lost':
      if (net.s !== 'on' && net.s !== 'starting') return keep;
      return { state: { ...state, net: { s: 'none' } }, effects: [...ending(state), { do: 'badge' }] };
    case 'stop':
      // The network watch ends here at once, whatever the page answers.
      return { state: { ...state, net: { s: 'none' } }, effects: [...ending(state), { do: 'badge' }] };
    case 'report':
      if (!ev.doc || ev.doc === state.doc) return keep;
      return { state: { ...state, doc: ev.doc }, effects: [] };
    case 'load':
    case 'closed':
      return { state: null, effects: [...(stored ? ending(state) : []), { do: 'dropReport' }, { do: 'badge' }] };
  }
}

/** The reading to show for a tab: its network part only when it belongs to the tab's network watch now. */
export function viewOf(network: string | null, report: PageReport | null): PageReport | null {
  if (!report) return null;
  const shown = network !== null && report.network && report.network.watch === network ? report.network : null;
  return { ...report, network: shown };
}

/** What the toolbar button shows for a tab. */
export function badgeOf(state: TabState | null, report: PageReport | null): { text: string; color: string } {
  return badgeFor(viewOf(watchId(state), report));
}

/** The network part of the popup: watched, offered (button) or refused by Chrome. */
export function netStatus(state: TabState | null): 'on' | 'off' | 'denied' {
  const s = state?.net.s;
  return s === 'on' ? 'on' : s === 'denied' ? 'denied' : 'off';
}

/** What the popup asks the background about a tab's network watch. */
export interface NetView {
  net: 'on' | 'off' | 'denied';
  /** The network watch's id while one runs. */
  watch: string | null;
}

/** What came of the person's last press of "Stop watching this page": the page said it stopped, or it didn't. */
export type StopResult = 'kept' | 'failed';

/**
 * What the popup's watch card shows. The page's own answer decides: a page
 * that says it stopped is stopped; a stop the page never confirmed is no
 * stop, and the card says so.
 */
export function cardMode(pageStopped: boolean, stop: StopResult | null): 'watching' | 'stopped' | 'stopFailed' {
  if (pageStopped) return 'stopped';
  return stop === 'failed' ? 'stopFailed' : 'watching';
}

/** What the page's watch answers when asked (WATCH_STATUS). */
export interface PageStatus {
  stopped: boolean;
  net: NetWatch | null;
  report: PageReport | null;
}

export function isPageStatus(x: unknown): x is PageStatus {
  if (!x || typeof x !== 'object') return false;
  const s = x as Partial<PageStatus>;
  return typeof s.stopped === 'boolean' && (s.net === null || isNetWatch(s.net)) && (s.report === null || (!!s.report && typeof s.report === 'object'));
}
