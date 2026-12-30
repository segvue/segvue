import { describe, expect, it } from 'vitest';
import { netWatchKey } from '../src/lib/page-report';
import { ASK_TTL_MS, isNetWatchMessage, netAskKey, NetWatches, NET_WATCH_MESSAGE, TabWatchState, watchOffKey } from '../src/lib/net-watch';

function setup() {
  const store = new Map<string, unknown>();
  const granted = new Set<string>();
  let now = 0;
  const w = new NetWatches({
    store: {
      get: async (key) => (key === null ? Object.fromEntries(store) : store.has(key) ? { [key]: store.get(key) } : {}),
      set: async (items) => void Object.entries(items).forEach(([k, v]) => store.set(k, v)),
      remove: async (keys) => void (Array.isArray(keys) ? keys : [keys]).forEach((k) => store.delete(k)),
    },
    contains: async (patterns) => patterns.every((p) => granted.has(p)),
    now: () => now,
  });
  return { w, store, granted, at: (t: number) => (now = t) };
}

const msg = { type: NET_WATCH_MESSAGE } as const;
const SITES = ['https://site.example/*', 'https://cdn.example/*'];

describe('the network watch the background keeps', () => {
  it('watches a tab only once Chrome says its sites are granted', async () => {
    const { w, store, granted } = setup();
    await w.handle({ ...msg, op: 'ask', tabId: 4, patterns: SITES });
    expect(store.has(netWatchKey(4))).toBe(false);
    // The popup answered yes, but Chrome hasn't granted the CDN.
    granted.add(SITES[0]!);
    await w.handle({ ...msg, op: 'answer', tabId: 4, granted: true });
    expect(store.has(netWatchKey(4))).toBe(false);
    expect(store.has(netAskKey(4))).toBe(false);
    await w.handle({ ...msg, op: 'ask', tabId: 4, patterns: SITES });
    granted.add(SITES[1]!);
    await w.handle({ ...msg, op: 'answer', tabId: 4, granted: true });
    expect(store.get(netWatchKey(4))).toMatchObject({ patterns: SITES, at: 0 });
  });

  it('follows a grant made after the popup closed, while the ask is fresh', async () => {
    const { w, store, granted, at } = setup();
    await w.handle({ ...msg, op: 'ask', tabId: 4, patterns: SITES });
    await w.handle({ ...msg, op: 'ask', tabId: 5, patterns: ['https://old.example/*'] });
    SITES.forEach((p) => granted.add(p));
    await w.granted();
    expect(store.has(netWatchKey(4))).toBe(true);
    at(ASK_TTL_MS + 1);
    granted.add('https://old.example/*');
    await w.granted();
    expect(store.has(netWatchKey(5))).toBe(false);
    expect(store.has(netAskKey(5))).toBe(false);
  });

  it('ends the watch when a grant is taken back, and on a stop until the person resumes', async () => {
    const { w, store, granted } = setup();
    SITES.forEach((p) => granted.add(p));
    await w.handle({ ...msg, op: 'ask', tabId: 4, patterns: SITES });
    await w.handle({ ...msg, op: 'answer', tabId: 4, granted: true });
    store.set(netWatchKey(9), true); // a mark without its sites
    granted.delete(SITES[1]!);
    await w.recheck();
    expect(store.has(netWatchKey(4))).toBe(false);
    expect(store.has(netWatchKey(9))).toBe(false);
    await w.handle({ ...msg, op: 'stop', tabId: 4 });
    expect(store.get(watchOffKey(4))).toBe(true);
    await w.handle({ ...msg, op: 'resume', tabId: 4 });
    expect(store.has(watchOffKey(4))).toBe(false);
    await w.handle({ ...msg, op: 'stop', tabId: 4 });
    await w.drop(4);
    expect([...store.keys()]).toEqual([]);
  });

  it('never starts a watch the person stopped while Chrome was still answering', async () => {
    const store = new Map<string, unknown>();
    let answer!: (yes: boolean) => void;
    const w = new NetWatches({
      store: {
        get: async (key) => (key === null ? Object.fromEntries(store) : store.has(key) ? { [key]: store.get(key) } : {}),
        set: async (items) => void Object.entries(items).forEach(([k, v]) => store.set(k, v)),
        remove: async (keys) => void (Array.isArray(keys) ? keys : [keys]).forEach((k) => store.delete(k)),
      },
      contains: () => new Promise((done) => (answer = done)),
      now: () => 0,
    });
    await w.handle({ ...msg, op: 'ask', tabId: 7, patterns: SITES });
    const late = w.granted();
    await new Promise((x) => setTimeout(x, 0));
    const stop = w.handle({ ...msg, op: 'stop', tabId: 7 });
    answer(true);
    await Promise.all([late, stop]);
    await w.handle({ ...msg, op: 'resume', tabId: 7 });
    // The grant came first, so the stop that followed ended it; nothing is left watching after the resume.
    expect(store.has(netWatchKey(7))).toBe(false);
    expect(store.has(netAskKey(7))).toBe(false);
  });

  it('starts no watch from an answer that comes after a stop', async () => {
    const { w, store, granted } = setup();
    SITES.forEach((p) => granted.add(p));
    await w.handle({ ...msg, op: 'ask', tabId: 4, patterns: SITES });
    await w.handle({ ...msg, op: 'stop', tabId: 4 });
    await w.handle({ ...msg, op: 'answer', tabId: 4, granted: true });
    expect(store.has(netWatchKey(4))).toBe(false);
  });

  it('takes only well-formed messages', () => {
    expect(isNetWatchMessage({ ...msg, op: 'ask', tabId: 1, patterns: ['https://a.example/*'] })).toBe(true);
    expect(isNetWatchMessage({ ...msg, op: 'ask', tabId: 1, patterns: [1] })).toBe(false);
    expect(isNetWatchMessage({ ...msg, op: 'answer', tabId: 1 })).toBe(false);
    expect(isNetWatchMessage({ ...msg, op: 'stop', tabId: '1' })).toBe(false);
    expect(isNetWatchMessage({ type: 'other', op: 'stop', tabId: 1 })).toBe(false);
  });
});

describe("the background's copy of each tab's watch", () => {
  const prefixes = { net: 'net:', off: 'off:', report: 'page:' };

  it('drops what is on its way whenever a network watch ends, also when a grant is taken back', () => {
    const ended: number[] = [];
    const s = new TabWatchState(prefixes, (tabId) => ended.push(tabId));
    s.mirror('net:7', { patterns: SITES, at: 100 });
    expect(s.watching(7)).toBe(true);
    expect(s.watched.get(7)).toBe(100);
    const before = s.gen(7);
    // recheck removed the key: Chrome no longer grants the sites.
    s.mirror('net:7', undefined);
    expect(ended).toEqual([7]);
    expect(s.watching(7)).toBe(false);
    expect(s.gen(7)).toBeGreaterThan(before);
    // A key that was never watched ends nothing.
    s.mirror('net:8', undefined);
    expect(ended).toEqual([7]);
  });

  it('follows stops and the document a watch runs in', () => {
    const s = new TabWatchState(prefixes, () => undefined);
    s.mirror('net:3', { patterns: SITES, at: 0 });
    s.mirror('off:3', true);
    expect(s.watching(3)).toBe(false);
    s.mirror('off:3', undefined);
    s.mirror('page:3', { documentId: 'DOC' });
    expect([s.watching(3), s.documents.get(3)]).toEqual([true, 'DOC']);
    s.mirror('page:3', undefined);
    expect(s.documents.has(3)).toBe(false);
  });
});
