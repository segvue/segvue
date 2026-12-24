import type { StorageAreaLike } from './stored';

export const RECENT_KEY = 'recentStreams';
export const RECENT_MAX = 10;
/** Off: no address is remembered, and the list is emptied. */
export const KEEP_RECENT_KEY = 'keepRecent';
export const parseKeepRecent = (raw: unknown) => raw !== false;

export interface RecentStream {
  url: string;
  openedAt: number;
}

/** Sent to the background, which keeps the list; see RecentList. */
export interface RecentMessage {
  type: 'segvue-recent';
  op: 'add' | 'remove';
  url: string;
}

export function parseRecent(raw: unknown): RecentStream[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is RecentStream => typeof item?.url === 'string' && typeof item?.openedAt === 'number');
}

export function withAdded(list: RecentStream[], url: string, now: number): RecentStream[] {
  return [{ url, openedAt: now }, ...list.filter((item) => item.url !== url)].slice(0, RECENT_MAX);
}

export function withRemoved(list: RecentStream[], url: string): RecentStream[] {
  return list.filter((item) => item.url !== url);
}

export function isRecentMessage(value: unknown): value is RecentMessage {
  const m = value as Partial<RecentMessage> | null;
  return m?.type === 'segvue-recent' && (m.op === 'add' || m.op === 'remove') && typeof m.url === 'string';
}

/**
 * The recent list, changed one step at a time. Only the background owns one,
 * so two tabs that start playing at once can't overwrite each other's entry.
 */
export class RecentList {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly area: StorageAreaLike,
    private readonly now: () => number = Date.now,
  ) {}

  apply(op: RecentMessage['op'], url: string): Promise<void> {
    const step = async () => {
      const keep = parseKeepRecent((await this.area.get(KEEP_RECENT_KEY))[KEEP_RECENT_KEY]);
      if (!keep) {
        await this.area.set({ [RECENT_KEY]: [] });
        return;
      }
      const data = await this.area.get(RECENT_KEY);
      const list = parseRecent(data[RECENT_KEY]);
      const next = op === 'add' ? withAdded(list, url, this.now()) : withRemoved(list, url);
      await this.area.set({ [RECENT_KEY]: next });
    };
    const run = this.queue.then(step);
    // A failed step must not stop the ones after it.
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function send(op: RecentMessage['op'], url: string): Promise<void> {
  const message: RecentMessage = { type: 'segvue-recent', op, url };
  // The list is a convenience: a lost update must not break playback or the popup.
  return browser.runtime.sendMessage(message).then(
    () => undefined,
    () => undefined,
  );
}

export const addRecent = (url: string) => send('add', url);
export const removeRecent = (url: string) => send('remove', url);

export function playerUrl(streamUrl: string, protocol?: 'hls' | 'dash'): string {
  const params = new URLSearchParams({ url: streamUrl });
  if (protocol) params.set('type', protocol);
  return `${browser.runtime.getURL('/player.html')}?${params.toString()}`;
}
