const KEY = 'recentStreams';
const MAX = 10;

export interface RecentStream {
  url: string;
  openedAt: number;
}

export async function getRecent(): Promise<RecentStream[]> {
  const data = await browser.storage.local.get(KEY);
  const list = data[KEY];
  return Array.isArray(list) ? (list as RecentStream[]) : [];
}

export async function addRecent(url: string): Promise<void> {
  const list = (await getRecent()).filter((item) => item.url !== url);
  list.unshift({ url, openedAt: Date.now() });
  await browser.storage.local.set({ [KEY]: list.slice(0, MAX) });
}

export async function removeRecent(url: string): Promise<RecentStream[]> {
  const list = (await getRecent()).filter((item) => item.url !== url);
  await browser.storage.local.set({ [KEY]: list });
  return list;
}

export function playerUrl(streamUrl: string, protocol?: 'hls' | 'dash'): string {
  const params = new URLSearchParams({ url: streamUrl });
  if (protocol) params.set('type', protocol);
  return `${browser.runtime.getURL('/player.html')}?${params.toString()}`;
}
