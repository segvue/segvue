export const RECENT_KEY = 'recentStreams';
const MAX = 10;

export interface RecentStream {
  url: string;
  openedAt: number;
}

export function parseRecent(raw: unknown): RecentStream[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is RecentStream => typeof item?.url === 'string' && typeof item?.openedAt === 'number');
}

export async function getRecent(): Promise<RecentStream[]> {
  const data = await browser.storage.local.get(RECENT_KEY);
  return parseRecent(data[RECENT_KEY]);
}

export async function addRecent(url: string): Promise<void> {
  const list = (await getRecent()).filter((item) => item.url !== url);
  list.unshift({ url, openedAt: Date.now() });
  await browser.storage.local.set({ [RECENT_KEY]: list.slice(0, MAX) });
}

export async function removeRecent(url: string): Promise<void> {
  const list = (await getRecent()).filter((item) => item.url !== url);
  await browser.storage.local.set({ [RECENT_KEY]: list });
}

export function playerUrl(streamUrl: string, protocol?: 'hls' | 'dash'): string {
  const params = new URLSearchParams({ url: streamUrl });
  if (protocol) params.set('type', protocol);
  return `${browser.runtime.getURL('/player.html')}?${params.toString()}`;
}
