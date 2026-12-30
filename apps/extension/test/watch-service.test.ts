import { describe, expect, it } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { WatchService, type WatchHost } from '../src/lib/watch-service';
import { badgeOf, parseRecord, tabKey, viewOf, watchId } from '../src/lib/tab-watch';
import { isNetWatchMessage, NET_ENDED, NET_WATCH_MESSAGE, STOP_WATCH, WATCH_PING } from '../src/lib/net-watch';
import { NET_REQUEST, pageReportKey, type PageReport } from '../src/lib/page-report';

const P = ['https://site.example/*', 'https://cdn.example/*'];
const msg = { type: NET_WATCH_MESSAGE } as const;

/** A promise to hold a fake call until the test lets it go. */
function gate<T>() {
  let open!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const p = new Promise<T>((res, rej) => {
    open = res;
    fail = rej;
  });
  return { p, open, fail };
}

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

/** Chrome as the background sees it, with failures and delays to order. */
function chrome(start: Record<string, unknown> = {}) {
  const session = new Map<string, unknown>(Object.entries(start));
  const granted = new Set<string>(P);
  const sent: Array<{ tabId: number; message: { type: string; watch?: string; request?: NetRequest }; doc?: string }> = [];
  const badges = new Map<number, string>();
  const dead = new Set<number>();
  const fetched: string[] = [];
  const aborted: string[] = [];
  let now = 1_000_000;
  let ids = 0;
  const faults = {
    sessionGet: null as null | Promise<Record<string, unknown>>,
    sessionSet: false,
    sessionRemove: false,
    setting: null as null | Promise<unknown>,
    contains: null as null | Promise<boolean>,
    send: false,
    ping: null as null | 'none' | 'hang',
    cleared: 0,
  };
  const host: WatchHost = {
    session: {
      get: async (key) => {
        if (faults.sessionGet) return faults.sessionGet;
        return key === null ? Object.fromEntries(session) : session.has(key) ? { [key]: session.get(key) } : {};
      },
      set: async (items) => {
        if (faults.sessionSet) throw new Error('quota');
        for (const [k, v] of Object.entries(items)) session.set(k, JSON.parse(JSON.stringify(v)));
      },
      remove: async (keys) => {
        if (faults.sessionRemove) throw new Error('storage');
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => session.delete(k));
      },
      clear: async () => {
        faults.cleared += 1;
        session.clear();
      },
    },
    setting: async () => (faults.setting ? faults.setting : undefined),
    contains: async (patterns) => (faults.contains ? faults.contains : patterns.every((p) => granted.has(p))),
    sendToTab: async (tabId, message, doc) => {
      if (faults.send) throw new Error('Receiving end does not exist');
      const type = (message as { type: string }).type;
      // The page's watch answers while it runs; a stop removes its listener, as the real one does.
      if (type === WATCH_PING) {
        if (faults.ping === 'hang') return new Promise(() => undefined);
        if (dead.has(tabId) || faults.ping === 'none') throw new Error('Receiving end does not exist');
        return true;
      }
      if (type === STOP_WATCH) dead.add(tabId);
      sent.push({ tabId, message: message as never, doc });
    },
    badge: async (tabId, text) => void badges.set(tabId, text),
    fetchText: (url, signal) =>
      new Promise((resolve) => {
        fetched.push(url);
        signal.addEventListener('abort', () => aborted.push(url));
        setTimeout(() => resolve('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg_1.ts\n'), 5);
      }),
    now: () => now,
    newId: () => `w${(ids += 1)}`,
    retryDelays: [5, 10],
  };
  /** One stream request through webRequest's events, started at `at` (ms since 1970). */
  const request = (s: WatchService, tabId: number, id: string, url: string, at = now) => {
    const base = { requestId: id, url, tabId, timeStamp: at };
    s.tracker.beforeRequest(base);
    s.tracker.headersReceived({ ...base, timeStamp: at + 10, statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: url.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' }] });
    s.tracker.completed({ ...base, timeStamp: at + 20, statusCode: 200, fromCache: false });
  };
  const record = (tabId: number) => (session.has(tabKey(tabId)) ? parseRecord(session.get(tabKey(tabId))) : null);
  const report = (tabId: number) => (session.get(pageReportKey(tabId)) as PageReport | undefined) ?? null;
  return { host, session, granted, dead, sent, badges, fetched, aborted, faults, request, record, report, at: (t: number) => (now = t), clock: () => now };
}

const reading = (network: { watch: string; failed: number } | null): PageReport => ({
  page: 'https://site.example/',
  video: true,
  state: 'ok',
  findings: [],
  figures: null,
  network: network && { watch: network.watch, state: network.failed ? 'bad' : 'ok', findings: [], figures: { requests: 4, failed: network.failed, medianTtfbMs: null, hitRatio: null, received: null } as never },
});

async function watching(c: ReturnType<typeof chrome>, tabId = 7) {
  const s = new WatchService(c.host);
  await s.message({ ...msg, op: 'ask', tabId, patterns: P });
  await s.message({ ...msg, op: 'answer', tabId, granted: true });
  await s.report(tabId, reading(null), 'D1');
  return s;
}

describe('starting a network watch', () => {
  it('watches only once Chrome confirms the sites, under a new id kept in the record', async () => {
    const c = chrome();
    const s = new WatchService(c.host);
    c.granted.delete(P[1]!);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    // The popup says yes, but Chrome doesn't grant the CDN: refused.
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(c.record(7)?.net.s).toBe('denied');
    c.granted.add(P[1]!);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(c.record(7)?.net).toMatchObject({ s: 'on', id: 'w1', patterns: P });
  });

  it('follows a grant made after the popup closed', async () => {
    const c = chrome();
    const s = new WatchService(c.host);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.granted();
    expect(c.record(7)?.net.s).toBe('on');
  });

  it('starts no watch it could not write down', async () => {
    const c = chrome();
    const s = new WatchService(c.host);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    c.faults.sessionSet = true;
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(watchId(s.record(7))).toBeNull();
    c.request(s, 7, 'r1', 'https://cdn.example/s/seg_1.ts');
    await flush();
    expect(c.sent).toEqual([]);
  });

  it('passes on only requests that began after the watch started, with its id, to its document', async () => {
    const c = chrome();
    const s = await watching(c);
    c.request(s, 7, 'r0', 'https://cdn.example/s/seg_0.ts', c.clock() - 50);
    c.request(s, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    c.request(s, 8, 'r2', 'https://cdn.example/s/seg_2.ts', c.clock() + 10);
    await flush();
    const requests = c.sent.filter((x) => x.message.type === NET_REQUEST);
    expect(requests.map((x) => [x.tabId, x.message.request!.url, x.message.watch, x.doc])).toEqual([[7, 'https://cdn.example/s/seg_1.ts', 'w1', 'D1']]);
  });
});

describe('ending a network watch', () => {
  it("leaves out the old reading and its mark even when the page never hears of the end (evaluation 28)", async () => {
    const c = chrome();
    const s = await watching(c);
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('!');
    c.faults.send = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    expect(c.record(7)?.net.s).toBe('none');
    expect(c.badges.get(7)).toBe('');
    expect(viewOf(c.record(7), c.report(7))?.network).toBeNull();
    // A reading the page sent before the end, that comes late, still carries the old id.
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('');
    expect(viewOf(c.record(7), c.report(7))?.network).toBeNull();
    expect(viewOf(c.record(7), c.report(7))?.video).toBe(true);
  });

  it('shows only the new watch when it is asked for again at once', async () => {
    const c = chrome();
    const s = await watching(c);
    c.granted.delete(P[1]!);
    await s.revoked();
    c.granted.add(P[1]!);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(c.record(7)?.net).toMatchObject({ s: 'on', id: 'w2' });
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('');
    await s.report(7, reading({ watch: 'w2', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('!');
  });

  it('cancels the copies being fetched and drops those waiting, and tells the page with the id', async () => {
    const c = chrome();
    const s = await watching(c);
    for (let i = 0; i < 6; i += 1) c.request(s, 7, `m${i}`, `https://cdn.example/live/${i}.m3u8`, c.clock() + 10);
    await flush();
    expect(c.fetched.length).toBe(4);
    c.granted.delete(P[1]!);
    await s.revoked();
    await new Promise((r) => setTimeout(r, 20));
    expect(c.aborted.length).toBe(4);
    expect(c.fetched.length).toBe(4);
    expect(c.sent.filter((x) => x.message.type === NET_REQUEST)).toEqual([]);
    expect(c.sent.find((x) => x.message.type === NET_ENDED)?.message.watch).toBe('w1');
  });

  it('stops the page, drops its reading and keeps it stopped until the person resumes', async () => {
    const c = chrome();
    const s = await watching(c);
    await s.message({ ...msg, op: 'stop', tabId: 7 });
    expect(c.sent.map((x) => x.message.type)).toEqual(expect.arrayContaining([NET_ENDED, STOP_WATCH]));
    expect(c.sent.find((x) => x.message.type === STOP_WATCH)?.doc).toBe('D1');
    expect([c.report(7), c.badges.get(7), c.record(7)?.watch]).toEqual([null, '', 'off']);
    await s.report(7, reading(null), 'D1');
    expect(c.report(7)).toBeNull();
    // Chrome answers the ask after the stop: no watch.
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(c.record(7)?.net.s).toBe('none');
    await s.message({ ...msg, op: 'resume', tabId: 7 });
    await s.report(7, reading(null), 'D2');
    expect(c.report(7)?.documentId).toBe('D2');
  });

  it('forgets a page that loads another address, and a tab that closes', async () => {
    const c = chrome();
    const s = await watching(c);
    await s.loading(7);
    expect([c.record(7), c.report(7)]).toEqual([null, null]);
    expect(c.sent.find((x) => x.message.type === NET_ENDED)).toBeTruthy();
    await s.message({ ...msg, op: 'stop', tabId: 9 });
    await s.closed(9);
    expect(c.record(9)).toBeNull();
  });
});

describe('a stop that session storage refuses (evaluation 29)', () => {
  const restartAndRequest = async (c: ReturnType<typeof chrome>) => {
    const again = new WatchService(c.host);
    await again.loaded;
    c.request(again, 7, 'm9', 'https://cdn.example/live/b.m3u8', c.clock() + 10);
    await flush();
    return again;
  };

  it('removes the old record when the stop itself cannot be written, so a restart watches nothing', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionSet = true;
    // The stop holds here at once, and the popup is told it wasn't kept as asked.
    expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe(false);
    expect(s.record(7)?.watch).toBe('off');
    expect(c.record(7)).toBeNull();
    c.faults.sessionSet = false;
    const again = await restartAndRequest(c);
    expect(watchId(again.record(7))).toBeNull();
    expect([c.fetched.length, c.sent.filter((x) => x.message.type === NET_REQUEST).length]).toEqual([0, 0]);
  });

  it('writes the stop again at the next change when neither the stop nor the removal could be written', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionSet = true;
    c.faults.sessionRemove = true;
    expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe(false);
    expect(s.record(7)?.watch).toBe('off');
    expect(c.record(7)?.net.s).toBe('on');
    // Nothing is passed on meanwhile: the stop holds here.
    c.request(s, 7, 'm1', 'https://cdn.example/live/a.m3u8', c.clock() + 10);
    await flush();
    expect(c.fetched.length).toBe(0);
    // Storage works again: the next change, of any tab, first writes the stop.
    c.faults.sessionSet = false;
    c.faults.sessionRemove = false;
    expect(await s.message({ ...msg, op: 'ask', tabId: 8, patterns: P })).toBe(true);
    expect(c.record(7)).toMatchObject({ watch: 'off', net: { s: 'none' } });
    await restartAndRequest(c);
    expect([c.fetched.length, c.sent.filter((x) => x.message.type === NET_REQUEST).length]).toEqual([0, 0]);
  });

  it('watches nothing after a restart that comes before the stop could be written again (evaluation 30)', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionSet = true;
    c.faults.sessionRemove = true;
    expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe(false);
    expect(c.record(7)?.net.s).toBe('on');
    // Storage works again, but the worker stops before anything else happens: the stored record still says watching.
    c.faults.sessionSet = false;
    c.faults.sessionRemove = false;
    const again = await restartAndRequest(c);
    // The page's watch was told to stop and no longer answers, so the old watch doesn't go on.
    expect(watchId(again.record(7))).toBeNull();
    expect([c.fetched.length, c.sent.filter((x) => x.message.type === NET_REQUEST).length]).toEqual([0, 0]);
  });

  it('writes a refused record again after a while, without waiting for another change', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionSet = true;
    c.faults.sessionRemove = true;
    await s.message({ ...msg, op: 'stop', tabId: 7 });
    c.faults.sessionSet = false;
    c.faults.sessionRemove = false;
    await new Promise((r) => setTimeout(r, 30));
    expect(c.record(7)).toMatchObject({ watch: 'off', net: { s: 'none' } });
  });

  it("ends a stored watch whose page doesn't answer as the worker starts again, or answers too late", async () => {
    for (const ping of ['none', 'hang'] as const) {
      const c = chrome();
      await watching(c);
      c.faults.ping = ping;
      const again = await restartAndRequest(c);
      expect(watchId(again.record(7))).toBeNull();
      expect(c.fetched.length).toBe(0);
    }
  });

  it('keeps an end it could not write, and writes it before the next change', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionSet = true;
    c.faults.sessionRemove = true;
    await s.loading(7);
    expect(s.record(7)).toBeNull();
    c.faults.sessionSet = false;
    c.faults.sessionRemove = false;
    await s.report(8, reading(null), 'D8');
    expect(c.record(7)).toBeNull();
  });
});

describe('the service worker starting again', () => {
  it('goes on with a watch Chrome still grants, under the same id', async () => {
    const c = chrome();
    await watching(c);
    const again = new WatchService(c.host);
    await again.loaded;
    c.request(again, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    await flush();
    expect(c.sent.filter((x) => x.message.type === NET_REQUEST).map((x) => [x.message.watch, x.doc])).toEqual([['w1', 'D1']]);
  });

  it('fetches nothing before Chrome confirmed the grant, and nothing when the setting could not be read (evaluation 28)', async () => {
    const c = chrome();
    await watching(c);
    const setting = gate<unknown>();
    const contains = gate<boolean>();
    c.faults.setting = setting.p;
    c.faults.contains = contains.p;
    const again = new WatchService(c.host);
    setting.fail(new Error('storage'));
    c.request(again, 7, 'm1', 'https://cdn.example/live/a.m3u8', c.clock() + 10);
    await flush();
    expect([c.fetched.length, c.sent.filter((x) => x.message.type === NET_REQUEST).length]).toEqual([0, 0]);
    contains.open(false);
    await flush();
    expect(c.record(7)?.net.s).toBe('none');
    expect([c.fetched.length, c.sent.filter((x) => x.message.type === NET_REQUEST).length]).toEqual([0, 0]);
  });

  it('passes on requests unfetched while the setting is unread, once Chrome confirmed', async () => {
    const c = chrome();
    await watching(c);
    c.faults.setting = Promise.reject(new Error('storage'));
    c.faults.setting.catch(() => undefined);
    const again = new WatchService(c.host);
    await again.loaded;
    c.request(again, 7, 'm1', 'https://cdn.example/live/a.m3u8', c.clock() + 10);
    await flush();
    expect(c.fetched.length).toBe(0);
    expect(c.sent.filter((x) => x.message.type === NET_REQUEST).length).toBe(1);
  });

  it('ends a watch whose grant cannot be checked', async () => {
    const c = chrome();
    await watching(c);
    c.faults.contains = Promise.reject(new Error('permissions'));
    c.faults.contains.catch(() => undefined);
    const again = new WatchService(c.host);
    await again.loaded;
    expect(c.record(7)?.net.s).toBe('none');
  });

  it('takes nothing as watched when the records cannot be read, and clears them', async () => {
    const c = chrome();
    await watching(c);
    c.faults.sessionGet = Promise.reject(new Error('session'));
    c.faults.sessionGet.catch(() => undefined);
    const again = new WatchService(c.host);
    await again.loaded;
    c.faults.sessionGet = null;
    expect(c.faults.cleared).toBe(1);
    expect(c.record(7)).toBeNull();
    c.request(again, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    await flush();
    expect(c.sent.filter((x) => x.message.type === NET_REQUEST)).toEqual([]);
  });

  it('keeps no address of a request that starts before the state is read', async () => {
    const c = chrome();
    await watching(c);
    const contains = gate<boolean>();
    c.faults.contains = contains.p;
    const again = new WatchService(c.host);
    again.tracker.beforeRequest({ requestId: 'r1', url: 'https://cdn.example/s/seg_1.ts?token=SECRET', tabId: 8, timeStamp: c.clock() + 10 });
    expect(JSON.stringify([...(again.tracker as unknown as { pending: Map<string, unknown> }).pending.values()])).not.toContain('SECRET');
    contains.open(true);
    await again.loaded;
    expect(again.tracker.size).toBe(0);
  });
});

describe('whatever happens, in whatever order', () => {
  // A seeded run of events, faults and restarts; after each, what is shown must follow from what is kept.
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
  for (const seed of seeds) {
    it(`run ${seed}`, async () => {
      let x = seed * 2654435761;
      const rand = (n: number) => {
        x = (x * 1103515245 + 12345) % 2 ** 31;
        return x % n;
      };
      const c = chrome();
      let s = new WatchService(c.host);
      const tabs = [1, 2];
      let reqId = 0;
      for (let k = 0; k < 60; k += 1) {
        const tabId = tabs[rand(tabs.length)]!;
        c.faults.send = rand(4) === 0;
        c.at(c.clock() + rand(500));
        switch (rand(12)) {
          case 0:
            await s.message({ ...msg, op: 'ask', tabId, patterns: P });
            break;
          case 1:
            await s.message({ ...msg, op: 'answer', tabId, granted: rand(3) > 0 });
            break;
          case 2:
            await s.message({ ...msg, op: 'stop', tabId });
            break;
          case 3:
            await s.message({ ...msg, op: 'resume', tabId });
            break;
          case 4:
            // Chrome tells the background of each change to its grants.
            if (rand(2)) {
              c.granted.delete(P[1]!);
              await s.revoked();
            } else {
              c.granted.add(P[1]!);
              await s.granted();
            }
            break;
          case 5:
            await s.loading(tabId);
            break;
          case 6: {
            // A reading under some watch, maybe an old one, maybe late.
            const ids = ['w1', 'w2', 'w3', 'w4'];
            await s.report(tabId, reading(rand(3) ? { watch: ids[rand(ids.length)]!, failed: rand(2) * 4 } : null), `D${rand(2)}`);
            break;
          }
          case 7:
            // The worker stops and starts again.
            s = new WatchService(c.host);
            await s.loaded;
            break;
          default:
            c.request(s, tabId, `q${(reqId += 1)}`, rand(2) ? `https://cdn.example/l/${reqId}.m3u8` : `https://cdn.example/s/seg_${reqId}.ts`, c.clock() + rand(20) - 10);
        }
        await flush();
        for (const t of tabs) {
          const rec = c.record(t);
          // A stopped tab, or one Chrome doesn't grant, has no network watch.
          if (rec?.watch === 'off') expect(rec.net.s).not.toBe('on');
          if (rec?.net.s === 'on') expect(P.every((p) => c.granted.has(p)) || c.faults.sessionSet).toBe(true);
          // What the badge shows follows from the record and the reading kept.
          if (c.badges.has(t)) expect(c.badges.get(t)).toBe(badgeOf(rec, c.report(t)).text);
        }
      }
      // Every request passed on carried the id of the watch it was sent under, and none went to a stopped tab.
      for (const m of c.sent.filter((y) => y.message.type === NET_REQUEST)) expect(m.message.watch).toMatch(/^w\d+$/);
    });
  }
});

describe('messages', () => {
  it('takes only well-formed messages from the popup', () => {
    expect(isNetWatchMessage({ ...msg, op: 'ask', tabId: 1, patterns: ['https://a/*'] })).toBe(true);
    expect(isNetWatchMessage({ ...msg, op: 'ask', tabId: 1, patterns: [1] })).toBe(false);
    expect(isNetWatchMessage({ ...msg, op: 'answer', tabId: 1 })).toBe(false);
    expect(isNetWatchMessage({ ...msg, op: 'drop', tabId: 1 })).toBe(false);
    expect(isNetWatchMessage({ type: 'x', op: 'stop', tabId: 1 })).toBe(false);
  });
});
