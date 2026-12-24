import { describe, expect, it } from 'vitest';
import { isRecentMessage, KEEP_RECENT_KEY, RECENT_KEY, RECENT_MAX, RecentList, withAdded, withRemoved, type RecentStream } from '../src/lib/recent';
import type { StorageAreaLike } from '../src/lib/stored';

/** Storage whose reads and writes take a moment, like chrome.storage. */
function slowStorage(): StorageAreaLike & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const later = () => new Promise((r) => setTimeout(r, 5));
  return {
    data,
    get: async (key) => {
      await later();
      return { [key]: structuredClone(data[key]) };
    },
    set: async (items) => {
      await later();
      Object.assign(data, items);
    },
  };
}

const urls = (list: unknown) => (list as RecentStream[]).map((item) => item.url);

describe('recent list', () => {
  it('keeps both entries when two tabs add at once', async () => {
    const area = slowStorage();
    const list = new RecentList(area);
    await Promise.all([list.apply('add', 'https://a/x.m3u8'), list.apply('add', 'https://b/y.mpd')]);
    expect(urls(area.data[RECENT_KEY])).toEqual(['https://b/y.mpd', 'https://a/x.m3u8']);
  });

  it('remembers nothing, and empties the list, when the setting is off', async () => {
    const area = slowStorage();
    const list = new RecentList(area);
    await list.apply('add', 'https://a/x.m3u8');
    area.data[KEEP_RECENT_KEY] = false;
    await list.apply('add', 'https://b/y.mpd');
    expect(area.data[RECENT_KEY]).toEqual([]);
  });

  it('moves a replayed stream to the top and keeps at most the limit', () => {
    let list: RecentStream[] = [];
    for (let i = 0; i < RECENT_MAX + 2; i++) list = withAdded(list, `https://h/${i}.m3u8`, i);
    expect(list).toHaveLength(RECENT_MAX);
    list = withAdded(list, 'https://h/5.m3u8', 99);
    expect(list[0]).toEqual({ url: 'https://h/5.m3u8', openedAt: 99 });
    expect(urls(list).filter((u) => u === 'https://h/5.m3u8')).toHaveLength(1);
    expect(urls(withRemoved(list, 'https://h/5.m3u8'))).not.toContain('https://h/5.m3u8');
  });

  it('keeps going after a failed write', async () => {
    const area = slowStorage();
    let fail = true;
    const flaky: StorageAreaLike = {
      get: area.get,
      set: async (items) => {
        if (fail) {
          fail = false;
          throw new Error('quota');
        }
        return area.set(items);
      },
    };
    const list = new RecentList(flaky);
    await expect(list.apply('add', 'https://a/x.m3u8')).rejects.toThrow('quota');
    await list.apply('add', 'https://b/y.mpd');
    expect(urls(area.data[RECENT_KEY])).toEqual(['https://b/y.mpd']);
  });

  it('accepts only its own messages', () => {
    expect(isRecentMessage({ type: 'segvue-recent', op: 'add', url: 'https://a/x.m3u8' })).toBe(true);
    expect(isRecentMessage({ type: 'segvue-recent', op: 'clear', url: 'x' })).toBe(false);
    expect(isRecentMessage({ type: 'other', op: 'add', url: 'x' })).toBe(false);
    expect(isRecentMessage(null)).toBe(false);
  });
});
