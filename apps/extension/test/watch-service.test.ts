import { describe, expect, it } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { WatchService, type WatchHost } from '../src/lib/watch-service';
import { PageControl, type Watching } from '../src/lib/page-control';
import { liveKey, watchId, type NetView } from '../src/lib/tab-watch';
import { isNetWatchMessage, NET_ENDED, NET_START, NET_WATCH_MESSAGE, STOP_WATCH, WATCH_STATUS } from '../src/lib/net-watch';
import { NET_REQUEST, type PageReport } from '../src/lib/page-report';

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

const reading = (network: { watch: string; failed: number } | null): PageReport => ({
  page: 'https://site.example/',
  video: true,
  state: 'ok',
  findings: [],
  figures: null,
  network: network && { watch: network.watch, state: network.failed ? 'bad' : 'ok', findings: [], figures: { requests: 4, failed: network.failed, medianTtfbMs: null, hitRatio: null, received: null } as never },
});

/** A tab's page with SegVue's watch in it: the real PageControl, over a watch that only notes what it was told. */
function fakePage() {
  const seen = { requests: [] as Array<[string, string]>, net: null as string | null, running: false };
  const control = new PageControl((): Watching => {
    seen.running = true;
    return {
      startNetwork: (id) => void (seen.net = id),
      endNetwork: (id) => void (seen.net === id && (seen.net = null)),
      addRequest: (r, w) => void seen.requests.push([r.url, w]),
      current: () => reading(seen.net ? { watch: seen.net, failed: 0 } : null),
      report: () => undefined,
      stop: () => void ((seen.running = false), (seen.net = null)),
    };
  });
  return { control, seen, mode: 'answers' as 'answers' | 'gone' | 'hang' };
}

/** Chrome as the background sees it, with its tabs' pages, failures and delays to order. */
function chrome() {
  const pages = new Map<number, ReturnType<typeof fakePage>>();
  const granted = new Set<string>(P);
  const sent: Array<{ tabId: number; message: { type: string; watch?: unknown; request?: NetRequest }; doc?: string }> = [];
  const badges = new Map<number, string>();
  const fetched: string[] = [];
  const aborted: string[] = [];
  let now = 1_000_000;
  let ids = 0;
  const session = new Map<string, unknown>();
  const faults = {
    setting: null as null | Promise<unknown>,
    contains: null as null | Promise<boolean>,
    tabs: null as null | Promise<number[]>,
    send: false,
    sessionGet: false,
    sessionSet: false,
    sessionRemove: false,
    /** Messages of these types reach the page, but its answer is lost. */
    lose: new Set<string>(),
  };
  const host: WatchHost = {
    session: {
      get: async (key) => {
        if (faults.sessionGet) throw new Error('session');
        return key === null ? Object.fromEntries(session) : session.has(key) ? { [key]: session.get(key) } : {};
      },
      set: async (items) => {
        if (faults.sessionSet) throw new Error('quota');
        for (const [k, v] of Object.entries(items)) session.set(k, v);
      },
      remove: async (keys) => {
        if (faults.sessionRemove) throw new Error('session');
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => session.delete(k));
      },
    },
    tabs: async () => (faults.tabs ? faults.tabs : [...pages.keys()]),
    setting: async () => (faults.setting ? faults.setting : undefined),
    contains: async (patterns) => (faults.contains ? faults.contains : patterns.every((p) => granted.has(p))),
    sendToTab: async (tabId, message, doc) => {
      sent.push({ tabId, message: message as never, doc });
      const page = pages.get(tabId);
      if (faults.send || !page || page.mode === 'gone') throw new Error('Receiving end does not exist');
      if (page.mode === 'hang') return new Promise(() => undefined);
      const answer = page.control.handle(message)?.answer;
      if (faults.lose.has((message as { type: string }).type)) return new Promise(() => undefined);
      return answer;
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
    answerTimeoutMs: 15,
    retryDelays: [20, 40],
  };
  /** One stream request through webRequest's events, started at `at` (ms since 1970). */
  const request = (s: WatchService, tabId: number, id: string, url: string, at = now) => {
    const base = { requestId: id, url, tabId, timeStamp: at };
    s.tracker.beforeRequest(base);
    s.tracker.headersReceived({ ...base, timeStamp: at + 10, statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: url.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' }] });
    s.tracker.completed({ ...base, timeStamp: at + 20, statusCode: 200, fromCache: false });
  };
  const open = (tabId: number) => {
    const page = fakePage();
    pages.set(tabId, page);
    return page;
  };
  const passed = () => sent.filter((x) => x.message.type === NET_REQUEST);
  return { host, session, pages, open, granted, sent, passed, badges, fetched, aborted, faults, request, at: (t: number) => (now = t), clock: () => now };
}

async function watching(c: ReturnType<typeof chrome>, tabId = 7) {
  if (!c.pages.has(tabId)) c.open(tabId);
  const s = new WatchService(c.host);
  await s.message({ ...msg, op: 'ask', tabId, patterns: P });
  await s.message({ ...msg, op: 'answer', tabId, granted: true });
  await s.report(tabId, reading(null), 'D1');
  return s;
}

describe('starting a network watch', () => {
  it('watches only once Chrome confirms the sites and the page took the new id', async () => {
    const c = chrome();
    const page = c.open(7);
    const s = new WatchService(c.host);
    c.granted.delete(P[1]!);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    // The popup says yes, but Chrome doesn't grant the CDN: refused.
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(s.state(7)?.net.s).toBe('denied');
    c.granted.add(P[1]!);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(s.state(7)?.net).toMatchObject({ s: 'on', id: 'w1', patterns: P });
    expect(page.control.status().net).toMatchObject({ id: 'w1', patterns: P });
    expect(await s.message({ ...msg, op: 'status', tabId: 7 })).toEqual({ net: 'on', watch: 'w1' } satisfies NetView);
  });

  it('follows a grant made after the popup closed', async () => {
    const c = chrome();
    c.open(7);
    const s = new WatchService(c.host);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.granted();
    expect(s.state(7)?.net.s).toBe('on');
  });

  for (const mode of ['gone', 'hang', 'stopped'] as const) {
    it(`starts no watch the page didn't take (${mode})`, async () => {
      const c = chrome();
      const page = c.open(7);
      if (mode === 'stopped') page.control.handle({ type: STOP_WATCH });
      else page.mode = mode;
      const s = new WatchService(c.host);
      await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
      await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
      expect(watchId(s.state(7))).toBeNull();
      expect(s.state(7)?.net.s).toBe('none');
      c.request(s, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
      await flush();
      expect(c.passed()).toEqual([]);
    });
  }

  it('passes on only requests that began after the watch started, with its id, to its document', async () => {
    const c = chrome();
    const s = await watching(c);
    c.open(8);
    c.request(s, 7, 'r0', 'https://cdn.example/s/seg_0.ts', c.clock() - 50);
    c.request(s, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    c.request(s, 8, 'r2', 'https://cdn.example/s/seg_2.ts', c.clock() + 10);
    await flush();
    expect(c.passed().map((x) => [x.tabId, x.message.request!.url, x.message.watch, x.doc])).toEqual([[7, 'https://cdn.example/s/seg_1.ts', 'w1', 'D1']]);
    expect(c.pages.get(7)!.seen.requests).toEqual([['https://cdn.example/s/seg_1.ts', 'w1']]);
  });

  it("passes on nothing while the page is being handed the watch", async () => {
    const c = chrome();
    const page = c.open(7);
    const s = new WatchService(c.host);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    page.mode = 'hang';
    const answer = s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    await flush();
    c.request(s, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    await answer;
    await flush();
    expect(c.passed()).toEqual([]);
  });
});

describe('ending a network watch', () => {
  it('leaves out the old reading and its mark even when the page never hears of the end (evaluation 28)', async () => {
    const c = chrome();
    const s = await watching(c);
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('!');
    c.faults.send = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    expect(s.state(7)?.net.s).toBe('none');
    expect(c.badges.get(7)).toBe('');
    // A reading the page sent before the end, or one from a page that never heard, still carries the old id.
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('');
  });

  it('shows only the new watch when it is asked for again at once', async () => {
    const c = chrome();
    const s = await watching(c);
    c.granted.delete(P[1]!);
    await s.revoked();
    c.granted.add(P[1]!);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(s.state(7)?.net).toMatchObject({ s: 'on', id: 'w2' });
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
    expect(c.passed()).toEqual([]);
    expect(c.sent.find((x) => x.message.type === NET_ENDED)?.message.watch).toBe('w1');
    expect(c.pages.get(7)!.control.status().net).toBeNull();
  });

  it('forgets a page that loads another address, and a tab that closes', async () => {
    const c = chrome();
    const s = await watching(c);
    await s.loading(7);
    expect(s.state(7)).toBeNull();
    expect(c.sent.find((x) => x.message.type === NET_ENDED)).toBeTruthy();
    await s.closed(9);
    expect(s.state(9)).toBeNull();
  });
});

describe('stopping the watch on a page', () => {
  it("counts the stop once the page said it stopped, and leaves the page's later readings out", async () => {
    const c = chrome();
    const s = await watching(c);
    const page = c.pages.get(7)!;
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe('kept');
    expect(c.sent.map((x) => x.message.type)).toEqual(expect.arrayContaining([NET_ENDED, STOP_WATCH]));
    expect(c.sent.find((x) => x.message.type === STOP_WATCH)?.doc).toBe('D1');
    expect([page.control.status().stopped, page.seen.running, watchId(s.state(7)), c.badges.get(7)]).toEqual([true, false, null, '']);
    // A reading on its way before the stop comes late: left out.
    await s.report(7, reading({ watch: 'w1', failed: 4 }), 'D1');
    expect(c.badges.get(7)).toBe('');
    // Chrome answers an ask after the stop: no watch, and the page wouldn't take one.
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(s.state(7)?.net.s).toBe('none');
    expect(await s.message({ ...msg, op: 'resume', tabId: 7 })).toBe(true);
    expect([page.control.status().stopped, page.seen.running]).toEqual([false, true]);
  });

  for (const mode of ['gone', 'hang'] as const) {
    it(`says a stop the page never confirmed failed, and ends the network watch anyway (${mode})`, async () => {
      const c = chrome();
      const s = await watching(c);
      c.pages.get(7)!.mode = mode;
      expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe('failed');
      expect(watchId(s.state(7))).toBeNull();
      c.request(s, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
      await flush();
      expect(c.passed()).toEqual([]);
    });
  }

  it("answers a resume the page can't take with no, so the popup starts a new watch", async () => {
    const c = chrome();
    const s = new WatchService(c.host);
    expect(await s.message({ ...msg, op: 'resume', tabId: 7 })).toBe(false);
  });
});

describe('the service worker starting again (evaluation 29–31)', () => {
  it("goes on with the page's network watch, under the same id, when Chrome still grants it", async () => {
    const c = chrome();
    await watching(c);
    const again = new WatchService(c.host);
    await again.loaded;
    expect(watchId(again.state(7))).toBe('w1');
    c.request(again, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    await flush();
    expect(c.passed().map((x) => x.message.watch)).toEqual(['w1']);
  });

  it('watches nothing on a page that said it stopped, whatever the old background held', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.send = true;
    // The stop never reached the page: the page goes on, so a restart may take its watch up again.
    expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe('failed');
    c.faults.send = false;
    expect(await s.message({ ...msg, op: 'stop', tabId: 7 })).toBe('kept');
    const again = new WatchService(c.host);
    await again.loaded;
    expect(again.state(7)).toBeNull();
    c.request(again, 7, 'r1', 'https://cdn.example/s/seg_1.ts', c.clock() + 10);
    await flush();
    expect(c.passed()).toEqual([]);
  });

  it('watches no network on a page whose watch the popup started anew (evaluation 31)', async () => {
    const c = chrome();
    await watching(c);
    // The page's watch went (another document) and the popup started a new one: it holds no network watch.
    c.open(7);
    const again = new WatchService(c.host);
    await again.loaded;
    expect(watchId(again.state(7))).toBeNull();
  });

  it('ends the page network watch whose sites Chrome no longer grants, or whose grant cannot be checked', async () => {
    for (const fault of ['revoked', 'error'] as const) {
      const c = chrome();
      await watching(c);
      if (fault === 'revoked') c.granted.delete(P[1]!);
      else {
        c.faults.contains = Promise.reject(new Error('permissions'));
        c.faults.contains.catch(() => undefined);
      }
      const again = new WatchService(c.host);
      await again.loaded;
      await flush();
      expect(watchId(again.state(7))).toBeNull();
      expect(c.pages.get(7)!.control.status().net).toBeNull();
    }
  });

  for (const mode of ['gone', 'hang'] as const) {
    it(`watches nothing on a page that doesn't answer (${mode})`, async () => {
      const c = chrome();
      await watching(c);
      c.pages.get(7)!.mode = mode;
      const again = new WatchService(c.host);
      await again.loaded;
      expect(again.state(7)).toBeNull();
    });
  }

  it('watches nothing when the tabs cannot be listed', async () => {
    const c = chrome();
    await watching(c);
    c.faults.tabs = Promise.reject(new Error('tabs'));
    c.faults.tabs.catch(() => undefined);
    const again = new WatchService(c.host);
    await again.loaded;
    expect(again.state(7)).toBeNull();
  });

  it('fetches nothing before the pages answered, and nothing when the setting could not be read (evaluation 28)', async () => {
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
    expect([c.fetched.length, c.passed().length]).toEqual([0, 0]);
    contains.open(true);
    await again.loaded;
    // A request that finished before the pages answered is dropped; later ones go on, with copies off (the setting couldn't be read).
    c.request(again, 7, 'm2', 'https://cdn.example/live/b.m3u8', c.clock() + 10);
    await flush();
    expect([c.fetched.length, c.passed().length]).toEqual([0, 1]);
  });

  it('keeps no address of a request that starts before the pages answered', async () => {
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

describe('ends and starts the page may not have heard (evaluation 32)', () => {
  const later = (ms = 80) => new Promise((r) => setTimeout(r, ms));

  it('keeps in session storage only the id of the network watch, while it is valid', async () => {
    const c = chrome();
    const s = await watching(c);
    expect(Object.fromEntries(c.session)).toEqual({ [liveKey(7)]: 'w1' });
    await s.message({ ...msg, op: 'stop', tabId: 7 });
    expect(c.session.size).toBe(0);
  });

  it('fetches nothing after a grant given again, until the person asks again (32.1)', async () => {
    const c = chrome();
    const s = await watching(c);
    // The end never reaches the page, however often it is told.
    c.faults.send = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    await later();
    c.faults.send = false;
    c.granted.add(P[1]!);
    expect(c.pages.get(7)!.control.status().net?.id).toBe('w1');
    const again = new WatchService(c.host);
    await again.loaded;
    c.request(again, 7, 'm1', 'https://cdn.example/live/a.m3u8', c.clock() + 10);
    await flush();
    await later(20);
    expect([c.fetched.length, c.passed().length, watchId(again.state(7))]).toEqual([0, 0, null]);
    // The page is told its watch ended.
    expect(c.pages.get(7)!.control.status().net).toBeNull();
  });

  it('tells the page again an end it missed, while the worker runs', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.send = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    c.faults.send = false;
    await later();
    expect(c.pages.get(7)!.control.status().net).toBeNull();
  });

  it("tells the page again a network watch it reports that isn't the tab's", async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.send = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    await later();
    c.faults.send = false;
    await s.report(7, reading({ watch: 'w1', failed: 0 }), 'D1');
    await flush();
    expect(c.pages.get(7)!.control.status().net).toBeNull();
  });

  it('asks the page again when its answer to a start is lost, and goes by what it holds (32.2)', async () => {
    const c = chrome();
    const page = c.open(7);
    const s = new WatchService(c.host);
    c.faults.lose.add(NET_START);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect([watchId(s.state(7)), page.control.status().net?.id]).toEqual(['w1', 'w1']);
  });

  it('cancels a start it could not confirm, on the page and in storage, so a restart watches nothing (32.2)', async () => {
    const c = chrome();
    const page = c.open(7);
    const s = new WatchService(c.host);
    c.faults.lose.add(NET_START);
    c.faults.lose.add(WATCH_STATUS);
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    await later();
    expect(s.state(7)?.net.s).toBe('none');
    expect([page.control.status().net, c.session.size]).toEqual([null, 0]);
    c.faults.lose.clear();
    const again = new WatchService(c.host);
    await again.loaded;
    expect(watchId(again.state(7))).toBeNull();
  });

  it('starts no watch whose id it could not keep', async () => {
    const c = chrome();
    c.open(7);
    const s = new WatchService(c.host);
    c.faults.sessionSet = true;
    await s.message({ ...msg, op: 'ask', tabId: 7, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 7, granted: true });
    expect(s.state(7)?.net.s).toBe('none');
    expect(c.sent.some((x) => x.message.type === NET_START)).toBe(false);
  });

  it('takes up no network watch when the kept ids cannot be read, and tells the page it ended', async () => {
    const c = chrome();
    await watching(c);
    c.faults.sessionGet = true;
    const again = new WatchService(c.host);
    await again.loaded;
    expect(watchId(again.state(7))).toBeNull();
    expect(c.pages.get(7)!.control.status().net).toBeNull();
  });

  it('watches nothing after a restart when the kept id could not be removed but the page heard the end', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionRemove = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    c.faults.sessionRemove = false;
    c.granted.add(P[1]!);
    const again = new WatchService(c.host);
    await again.loaded;
    expect(watchId(again.state(7))).toBeNull();
  });

  it('overwrites a kept id it could not remove with one no watch has (33.2)', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionRemove = true;
    c.faults.send = true;
    c.granted.delete(P[1]!);
    await s.revoked();
    expect(c.session.get(liveKey(7))).toBe('');
    // The page never heard either; the grant is given again, and the worker starts again.
    c.faults.sessionRemove = false;
    c.faults.send = false;
    c.granted.add(P[1]!);
    const again = new WatchService(c.host);
    await again.loaded;
    c.request(again, 7, 'm1', 'https://cdn.example/live/a.m3u8', c.clock() + 10);
    await flush();
    await later(20);
    expect([c.fetched.length, watchId(again.state(7)), c.session.size]).toEqual([0, null, 0]);
  });

  it('removes a kept id it could neither remove nor overwrite, a little later', async () => {
    const c = chrome();
    const s = await watching(c);
    c.faults.sessionRemove = true;
    c.faults.sessionSet = true;
    await s.message({ ...msg, op: 'stop', tabId: 7 });
    c.faults.sessionRemove = false;
    c.faults.sessionSet = false;
    await later();
    expect(c.session.size).toBe(0);
  });

  it("ends every tab that lost its grant at once, however slowly one page answers (33.1)", async () => {
    const c = chrome();
    const s = await watching(c, 7);
    c.open(8);
    await s.message({ ...msg, op: 'ask', tabId: 8, patterns: P });
    await s.message({ ...msg, op: 'answer', tabId: 8, granted: true });
    c.pages.get(7)!.mode = 'hang';
    c.granted.delete(P[1]!);
    const done = s.revoked();
    await flush();
    expect([s.state(7)?.net.s, s.state(8)?.net.s]).toEqual(['none', 'none']);
    c.request(s, 8, 'm1', 'https://site.example/live/a.m3u8', c.clock() + 10);
    await done;
    await flush();
    await later(20);
    expect([c.fetched.length, c.passed().length]).toEqual([0, 0]);
  });

  it("doesn't hold up other tabs while a page is slow to answer a start or a stop", async () => {
    const c = chrome();
    const s = await watching(c, 7);
    c.open(8);
    c.pages.get(8)!.mode = 'hang';
    await s.message({ ...msg, op: 'ask', tabId: 8, patterns: P });
    const answer = s.message({ ...msg, op: 'answer', tabId: 8, granted: true });
    const stop = s.message({ ...msg, op: 'stop', tabId: 8 });
    await flush();
    // Tab 7 is ended at once, while tab 8's page still hasn't answered.
    c.granted.delete(P[1]!);
    await s.revoked();
    expect(s.state(7)?.net.s).toBe('none');
    expect([await answer, await stop]).toEqual([true, 'failed']);
  });
});

describe('whatever happens, in whatever order', () => {
  // A seeded run of events, faults and restarts; after each, the background never watches more than the page holds.
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
  for (const seed of seeds) {
    it(`run ${seed}`, async () => {
      let x = seed * 2654435761;
      const rand = (n: number) => {
        x = (x * 1103515245 + 12345) % 2 ** 31;
        return x % n;
      };
      const c = chrome();
      const tabs = [1, 2];
      for (const t of tabs) c.open(t);
      let s = new WatchService(c.host);
      let reqId = 0;
      for (let k = 0; k < 60; k += 1) {
        const tabId = tabs[rand(tabs.length)]!;
        c.faults.send = rand(5) === 0;
        c.faults.sessionSet = rand(8) === 0;
        c.faults.sessionRemove = rand(8) === 0;
        c.faults.sessionGet = rand(10) === 0;
        c.faults.lose.clear();
        if (rand(6) === 0) c.faults.lose.add(rand(2) ? NET_START : NET_ENDED);
        c.pages.get(tabId)!.mode = rand(8) === 0 ? 'hang' : 'answers';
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
            // The popup resumes, and starts a watch where the page's didn't take it.
            if (!(await s.message({ ...msg, op: 'resume', tabId })) && c.pages.get(tabId)!.control.status().stopped) c.pages.get(tabId)!.control.handle({ type: 'x' });
            break;
          case 4:
            if (rand(2)) {
              c.granted.delete(P[1]!);
              await s.revoked();
            } else {
              c.granted.add(P[1]!);
              await s.granted();
            }
            break;
          case 5:
            // Another page in the tab: a new document, with a new watch.
            await s.loading(tabId);
            c.open(tabId);
            break;
          case 6: {
            const ids = ['w1', 'w2', 'w3', 'w4'];
            await s.report(tabId, reading(rand(3) ? { watch: ids[rand(ids.length)]!, failed: rand(2) * 4 } : null), `D${rand(2)}`);
            break;
          }
          case 7:
            s = new WatchService(c.host);
            await s.loaded;
            break;
          default:
            c.request(s, tabId, `q${(reqId += 1)}`, rand(2) ? `https://cdn.example/l/${reqId}.m3u8` : `https://cdn.example/s/seg_${reqId}.ts`, c.clock() + rand(20) - 10);
        }
        await flush();
        for (const t of tabs) {
          const id = watchId(s.state(t));
          const page = c.pages.get(t)!.control.status();
          // The background watches a tab's network only under the watch its page holds, never on a stopped page.
          if (id !== null) expect([page.stopped, page.net?.id]).toEqual([false, id]);
          // A mark for a network failure only under a network watch.
          if (c.badges.get(t) === '!') expect(id).not.toBeNull();
        }
      }
      // A page reads only requests of the network watch it took.
      for (const t of tabs) for (const [, w] of c.pages.get(t)!.seen.requests) expect(w).toMatch(/^w\d+$/);
    });
  }
});

describe('messages', () => {
  it('takes only well-formed messages from the popup', () => {
    expect(isNetWatchMessage({ ...msg, op: 'ask', tabId: 1, patterns: ['https://a/*'] })).toBe(true);
    expect(isNetWatchMessage({ ...msg, op: 'status', tabId: 1 })).toBe(true);
    expect(isNetWatchMessage({ ...msg, op: 'ask', tabId: 1, patterns: [1] })).toBe(false);
    expect(isNetWatchMessage({ ...msg, op: 'answer', tabId: 1 })).toBe(false);
    expect(isNetWatchMessage({ ...msg, op: 'drop', tabId: 1 })).toBe(false);
    expect(isNetWatchMessage({ type: 'x', op: 'stop', tabId: 1 })).toBe(false);
  });

  it("hands the page a network watch it can read: id, sites and start", async () => {
    const c = chrome();
    await watching(c);
    expect(c.sent.find((x) => x.message.type === NET_START)?.message.watch).toEqual({ id: 'w1', patterns: P, since: 1_000_000 });
  });
});
