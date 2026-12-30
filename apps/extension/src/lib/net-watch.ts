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
  at?: number;
}

const patternsOf = (raw: unknown): string[] | null => {
  const p = raw && typeof raw === 'object' ? (raw as Entry).patterns : null;
  return Array.isArray(p) && p.length > 0 && p.every((x) => typeof x === 'string') ? p : null;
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

export class NetWatches {
  constructor(private readonly host: NetWatchHost) {}

  async handle(m: NetWatchMessage): Promise<void> {
    const { tabId } = m;
    switch (m.op) {
      case 'ask':
        await this.host.store.set({ [netAskKey(tabId)]: { patterns: m.patterns, at: this.host.now() } satisfies Entry });
        return;
      case 'answer': {
        const key = netAskKey(tabId);
        const asked = patternsOf((await this.host.store.get(key))[key]);
        await this.host.store.remove(key);
        if (m.granted && asked && (await this.host.contains(asked))) await this.host.store.set({ [netWatchKey(tabId)]: { patterns: asked } satisfies Entry });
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
  }

  /** Chrome granted sites: a tab still asking for them is watched from now on (the popup may have closed during the prompt). */
  async granted(): Promise<void> {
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
      if (await this.host.contains(asked)) {
        await this.host.store.remove(key);
        await this.host.store.set({ [netWatchKey(tabId)]: { patterns: asked } satisfies Entry });
      }
    }
  }

  /** Sites were taken back, or the background started again: a watch whose sites aren't all granted any more ends. */
  async recheck(): Promise<void> {
    const items = await this.host.store.get(null);
    for (const [key, raw] of Object.entries(items)) {
      if (!key.startsWith(NET_WATCH_PREFIX)) continue;
      const patterns = patternsOf(raw);
      if (!patterns || !(await this.host.contains(patterns))) await this.host.store.remove(key);
    }
  }

  /** The tab closed or loads another page: what the person asked of the old page goes with it. */
  async drop(tabId: number): Promise<void> {
    await this.host.store.remove([netWatchKey(tabId), netAskKey(tabId), watchOffKey(tabId)]);
  }
}
