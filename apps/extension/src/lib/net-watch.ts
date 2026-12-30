import { netWatchKey, NET_WATCH_PREFIX } from './page-report';

/**
 * Whether a tab's watch is on, and whether its stream requests are watched:
 * kept by the background, which can check Chrome's grants after the popup has
 * gone. The popup only tells it what the person did.
 *
 * - `net:<tabId>` (page-report.ts): the tab's stream requests are watched; it
 *   holds the site patterns Chrome granted for it, so a grant taken back ends it.
 * - `ask:<tabId>`: the person pressed the button and Chrome is asking; it
 *   becomes `net:` only once Chrome says the sites are granted.
 * - `off:<tabId>`: the person stopped the watch on this page; opening the
 *   popup doesn't start it again until they ask. Gone when the tab loads another page.
 */

export const NET_ASK_PREFIX = 'ask:';
export const netAskKey = (tabId: number): string => `${NET_ASK_PREFIX}${tabId}`;
export const WATCH_OFF_PREFIX = 'off:';
export const watchOffKey = (tabId: number): string => `${WATCH_OFF_PREFIX}${tabId}`;

/** Local-storage key of the setting that lets the background fetch a watched page's playlists again. On unless turned off. */
export const REFETCH_KEY = 'refetchManifests';
export const parseRefetch = (raw: unknown): boolean => raw !== false;

/** An ask older than this is no longer the person's: a grant made later elsewhere doesn't start the watch. */
export const ASK_TTL_MS = 10 * 60_000;

export const NET_WATCH_MESSAGE = 'segvue:netWatch';
/** Sent to the page's watch to stop it. */
export const STOP_WATCH = 'segvue:stopWatch';
/** Sent to the page's watch when its network watch ended (a grant taken back): the network reading goes, the video watch stays. */
export const NET_ENDED = 'segvue:netEnded';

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

interface Entry {
  patterns: string[];
  /** For an ask: when it was made. For a watch: when it started (ms since 1970); requests that began earlier are left out. */
  at?: number;
}

const patternsOf = (raw: unknown): string[] | null => {
  const p = raw && typeof raw === 'object' ? (raw as Entry).patterns : null;
  return Array.isArray(p) && p.length > 0 && p.every((x) => typeof x === 'string') ? p : null;
};

/** When the watch in a `net:` entry started; 0 for an entry without one. */
export const watchSince = (raw: unknown): number => {
  const at = raw && typeof raw === 'object' ? (raw as Entry).at : undefined;
  return typeof at === 'number' && Number.isFinite(at) ? at : 0;
};

export interface NetWatchHost {
  store: {
    get(key: string | null): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(key: string | string[]): Promise<void>;
  };
  /** Whether Chrome grants all these site patterns now. */
  contains(patterns: string[]): Promise<boolean>;
  now(): number;
}

/**
 * Every change runs after the one before has finished, so an answer from
 * Chrome that comes late can never start a watch the person stopped in the
 * meantime: a watch starts only while its ask is still the one made, and
 * the tab isn't stopped.
 */
export class NetWatches {
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly host: NetWatchHost) {}

  private serial(work: () => Promise<void>): Promise<void> {
    const next = this.chain.then(work, work);
    this.chain = next.catch(() => undefined);
    return next;
  }

  handle(m: NetWatchMessage): Promise<void> {
    return this.serial(async () => {
      const { tabId } = m;
      switch (m.op) {
        case 'ask':
          await this.host.store.set({ [netAskKey(tabId)]: { patterns: m.patterns, at: this.host.now() } satisfies Entry });
          return;
        case 'answer': {
          const key = netAskKey(tabId);
          const raw = (await this.host.store.get(key))[key];
          await this.host.store.remove(key);
          const asked = patternsOf(raw);
          if (m.granted && asked) await this.promote(tabId, asked);
          return;
        }
        case 'stop':
          await this.host.store.remove([netWatchKey(tabId), netAskKey(tabId)]);
          await this.host.store.set({ [watchOffKey(tabId)]: true });
          return;
        case 'resume':
          await this.host.store.remove(watchOffKey(tabId));
          return;
      }
    });
  }

  /** Chrome granted sites: a tab still asking for them is watched from now on (the popup may have closed during the prompt). */
  granted(): Promise<void> {
    return this.serial(async () => {
      const items = await this.host.store.get(null);
      const now = this.host.now();
      for (const [key, raw] of Object.entries(items)) {
        if (!key.startsWith(NET_ASK_PREFIX)) continue;
        const tabId = Number(key.slice(NET_ASK_PREFIX.length));
        const asked = patternsOf(raw);
        const at = (raw as Entry | null)?.at ?? 0;
        if (!asked || now - at > ASK_TTL_MS) {
          await this.host.store.remove(key);
          continue;
        }
        if (await this.promote(tabId, asked)) await this.host.store.remove(key);
      }
    });
  }

  /** Starts the tab's watch if Chrome grants the sites and the tab isn't stopped; whether it did. */
  private async promote(tabId: number, patterns: string[]): Promise<boolean> {
    if (!(await this.host.contains(patterns))) return false;
    const off = watchOffKey(tabId);
    if ((await this.host.store.get(off))[off]) return false;
    await this.host.store.set({ [netWatchKey(tabId)]: { patterns, at: this.host.now() } satisfies Entry });
    return true;
  }

  /** Sites were taken back, or the background started again: a watch whose sites aren't all granted any more ends. */
  recheck(): Promise<void> {
    return this.serial(async () => {
      const items = await this.host.store.get(null);
      for (const [key, raw] of Object.entries(items)) {
        if (!key.startsWith(NET_WATCH_PREFIX)) continue;
        const patterns = patternsOf(raw);
        if (!patterns || !(await this.host.contains(patterns))) await this.host.store.remove(key);
      }
    });
  }

  /** The tab closed or loads another page: what the person asked of the old page goes with it. */
  drop(tabId: number): Promise<void> {
    return this.serial(() => this.host.store.remove([netWatchKey(tabId), netAskKey(tabId), watchOffKey(tabId)]));
  }
}

/**
 * The background's copy of what session storage says of each tab, kept as
 * each key changes: which tabs' stream requests are watched and since when,
 * which the person stopped, the document each watch runs in, and a
 * generation per tab that a request carries from its start. When a tab's
 * network watch ends for any reason (a stop, a grant taken back, another
 * page), `onNetworkEnd` runs, so what is on its way for it is dropped.
 */
export class TabWatchState {
  readonly watched = new Map<number, number>();
  readonly stopped = new Set<number>();
  readonly documents = new Map<number, string>();
  private readonly generation = new Map<number, number>();

  constructor(
    private readonly prefixes: { net: string; off: string; report: string },
    private readonly onNetworkEnd: (tabId: number) => void,
  ) {}

  gen(tabId: number): number {
    return this.generation.get(tabId) ?? 0;
  }

  bump(tabId: number): void {
    this.generation.set(tabId, this.gen(tabId) + 1);
  }

  /** Whether a tab's requests are watched now. */
  watching(tabId: number): boolean {
    return this.watched.has(tabId) && !this.stopped.has(tabId);
  }

  /** The network watch of a tab ends now (also before storage says so). */
  endNetwork(tabId: number): void {
    this.watched.delete(tabId);
    this.bump(tabId);
    this.onNetworkEnd(tabId);
  }

  mirror(key: string, value: unknown): void {
    const { net, off, report } = this.prefixes;
    const tabOf = (prefix: string) => Number(key.slice(prefix.length));
    if (key.startsWith(net)) {
      const tabId = tabOf(net);
      if (value === undefined) {
        if (this.watched.has(tabId)) this.endNetwork(tabId);
        else this.bump(tabId);
      } else {
        this.watched.set(tabId, watchSince(value));
        this.bump(tabId);
      }
    } else if (key.startsWith(off)) {
      if (value === undefined) this.stopped.delete(tabOf(off));
      else this.stopped.add(tabOf(off));
    } else if (key.startsWith(report)) {
      const doc = (value as { documentId?: unknown } | undefined)?.documentId;
      if (typeof doc === 'string') this.documents.set(tabOf(report), doc);
      else this.documents.delete(tabOf(report));
    }
  }
}
