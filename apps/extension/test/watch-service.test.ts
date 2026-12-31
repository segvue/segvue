import { describe, expect, it } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { OPEN_STARTS, WatchService, type HubPort, type WatchHost } from '../src/lib/watch-service';
import { ASK_TTL_MS, PageControl, START_TIMEOUT_MS, type Watching } from '../src/lib/page-control';
import { KEPT_WATCH_FIELDS, NET_ANSWER, NET_ASK, RESOURCES, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type PageStatus } from '../src/lib/net-watch';
import type { PageReport } from '../src/lib/page-report';
import { badgeOf } from '../src/lib/tab-watch';
import { fakePair, type FakePair } from './ports';

const P = ['https://site.example/*', 'https://cdn.example/*'];

const reading = (network: { watch: string; failed: number } | null, bad = false): PageReport => ({
  page: 'https://site.example/',
  video: true,
  state: bad ? 'bad' : 'ok',
  findings: [],
  figures: null,
  network: network && { watch: network.watch, state: network.failed ? 'bad' : 'ok', findings: [], figures: { requests: 4, failed: network.failed, medianTtfbMs: null, hitRatio: null, received: null } as never },
});

const microtasks = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

/** One page (document) in a tab: the real PageControl over a watch that only notes what it was told. */
interface Doc {
  control: PageControl;
  seen: { net: string | null; running: boolean; requests: Array<[string, string]>; failed: number; bad: boolean };
  pairs: FakePair[];
  gone: boolean;
}

/** Chrome, the background and the tabs' pages, with a hand-driven clock and message delivery. */
function world() {
  const granted = new Set<string>(P);
  const badges = new Map<number, string>();
  const fetched: string[] = [];
  const aborted: string[] = [];
  const posted: Array<{ tabId: number; watch: string }> = [];
  let now = 1_000_000;
  let ids = 0;
  const timers: Array<{ at: number; every: number | null; fn: () => void; dead: boolean }> = [];
  const faults = { contains: null as null | Promise<boolean> };
  const awake = { on: false, calls: 0 };
  const host: WatchHost = {
    awake: (on) => void ((awake.on = on), (awake.calls += 1)),
    setting: async () => undefined,
    contains: async (patterns) => (faults.contains ? faults.contains : patterns.every((p) => granted.has(p))),
    badge: async (tabId, text) => void badges.set(tabId, text),
    fetchText: (url, signal) =>
      new Promise((resolve) => {
        fetched.push(url);
        signal.addEventListener('abort', () => aborted.push(url));
        setTimeout(() => resolve('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg_1.ts\n'), 5);
      }),
  };
  const w = {
    host,
    service: new WatchService(host),
    docs: new Map<number, Doc>(),
    granted,
    badges,
    fetched,
    aborted,
    posted,
    faults,
    awake,
    /** The playlists the page loaded before (what the page's watch reads from Resource Timing). */
    seeds: [] as string[],
    clock: () => now,
    /** The popup injects the page watch into the tab's page (a new document when `fresh`). */
    open(tabId: number): Doc {
      const seen = { net: null as string | null, running: false, requests: [] as Array<[string, string]>, failed: 0, bad: false };
      const pairs: FakePair[] = [];
      let control!: PageControl;
      const doc: Doc = { control: null as unknown as PageControl, seen, pairs, gone: false };
      const watching = (): Watching => {
        seen.running = true;
        return {
          startNetwork: (id) => void (seen.net = id),
          endNetwork: (id) => void (seen.net === id && (seen.net = null)),
          addRequest: (r, watch) => {
            // A page reads only requests of the network watch it holds now.
            expect(control.status().net?.id).toBe(watch);
            seen.requests.push([r.url, watch]);
          },
          current: () => reading(seen.net ? { watch: seen.net, failed: seen.failed } : null, seen.bad),
          report: () => control?.send(reading(seen.net ? { watch: seen.net, failed: seen.failed } : null, seen.bad)),
          stop: () => void ((seen.running = false), (seen.net = null)),
        };
      };
      control = new PageControl(watching, {
        connect: () => {
          // A document that went opens nothing.
          if (doc.gone) return null;
          const pair = fakePair();
          pairs.push(pair);
          // Watch who the background sends requests to.
          const post = pair.hub.postMessage.bind(pair.hub);
          pair.hub.postMessage = (m: unknown) => {
            const x = m as { type: string; watch?: string };
            if (x.type === 'request') posted.push({ tabId, watch: x.watch! });
            post(m);
          };
          w.service.connect(pair.hub as unknown as HubPort, tabId);
          return pair.page;
        },
        now: () => now,
        newId: () => `w${(ids += 1)}`,
        manifests: () => w.seeds,
        after: (ms, fn) => {
          const t = { at: now + ms, every: null, fn, dead: false };
          timers.push(t);
          return () => void (t.dead = true);
        },
      });
      doc.control = control;
      control.again();
      w.docs.set(tabId, doc);
      return doc;
    },
    page(tabId: number): Doc {
      return w.docs.get(tabId)!;
    },
    tell(tabId: number, message: object): unknown {
      return w.page(tabId).control.handle(message)?.answer;
    },
    status(tabId: number): PageStatus {
      return w.page(tabId).control.status();
    },
    /** Every message on its way is delivered, and what follows from it, until nothing moves. */
    async settle(): Promise<void> {
      for (let i = 0; i < 20; i += 1) {
        let moved = 0;
        for (const d of w.docs.values()) for (const p of d.pairs) moved += p.flush();
        await microtasks();
        await new Promise((r) => setTimeout(r, 0));
        for (const d of w.docs.values()) for (const p of d.pairs) moved += p.queued();
        if (!moved) break;
      }
    },
    /** The person presses "Watch the network too" and Chrome answers. */
    async ask(tabId: number, yes = true): Promise<void> {
      w.tell(tabId, { type: NET_ASK, patterns: P });
      w.tell(tabId, { type: NET_ANSWER, granted: yes });
      await w.settle();
    },
    /** Chrome stops the service worker: every port drops, and a new background starts empty. */
    restart(): void {
      // The stopped worker's timers went with it; a page that connects again starts a new worker.
      awake.on = false;
      w.service = new WatchService(host);
      for (const d of w.docs.values()) for (const p of [...d.pairs]) p.drop();
    },
    /** The tab loads another page: the old document and its port go. */
    navigate(tabId: number): Doc {
      const old = w.docs.get(tabId);
      if (old) old.gone = true;
      for (const p of [...(old?.pairs ?? [])]) p.drop();
      return w.open(tabId);
    },
    advance(ms: number): void {
      now += ms;
      for (const t of [...timers]) {
        while (!t.dead && t.at <= now) {
          t.fn();
          if (t.every === null) t.dead = true;
          else t.at += t.every;
        }
      }
    },
    /** One stream request through webRequest's events, started at `at` (ms since 1970). */
    request(tabId: number, id: string, url: string, at = now + 10): void {
      const s = w.service;
      const base = { requestId: id, url, tabId, timeStamp: at };
      s.tracker.beforeRequest(base);
      s.tracker.headersReceived({ ...base, timeStamp: at + 10, statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: url.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' }] });
      s.tracker.completed({ ...base, timeStamp: at + 20, statusCode: 200, fromCache: false });
    },
    later: (ms = 30) => new Promise((r) => setTimeout(r, ms)),
  };
  return w;
}

async function watching(w: ReturnType<typeof world>, tabId = 7) {
  w.open(tabId);
  await w.settle();
  await w.ask(tabId);
  return w.status(tabId).net!.id;
}

describe('starting a network watch', () => {
  it('starts only when the person asks and Chrome grants the sites, on the page and here alike', async () => {
    const w = world();
    w.open(7);
    await w.settle();
    expect(w.service.watching(7)).toBeNull();
    await w.ask(7);
    const id = w.status(7).net?.id;
    expect([w.status(7).phase, id, w.service.watching(7)?.id]).toEqual(['on', 'w1', 'w1']);
    w.request(7, 'r1', 'https://cdn.example/s/seg_1.ts');
    await w.settle();
    expect(w.page(7).seen.requests).toEqual([['https://cdn.example/s/seg_1.ts', 'w1']]);
  });

  it('says Chrome refused when the person or Chrome says no', async () => {
    const w = world();
    w.open(7);
    await w.ask(7, false);
    expect(w.status(7).phase).toBe('denied');
    w.granted.delete(P[1]!);
    await w.ask(7, true);
    expect([w.status(7).phase, w.service.watching(7)]).toEqual(['denied', null]);
  });

  it('follows a grant made after the popup closed, but not one made long after the ask', async () => {
    const w = world();
    w.open(7);
    w.open(8);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(8, { type: NET_ASK, patterns: P });
    w.advance(ASK_TTL_MS + 1);
    w.tell(7, { type: NET_ASK, patterns: P });
    await w.settle();
    w.service.granted();
    await w.settle();
    // Tab 8's ask ran out: it shows nothing waiting, and the grant doesn't start it.
    expect([w.status(7).phase, w.status(8).phase]).toEqual(['on', 'none']);
  });

  it('passes on only requests that began after the watch started, and only to its tab', async () => {
    const w = world();
    await watching(w, 7);
    w.open(8);
    await w.settle();
    w.request(7, 'r0', 'https://cdn.example/s/seg_0.ts', w.clock() - 50);
    w.request(7, 'r1', 'https://cdn.example/s/seg_1.ts');
    w.request(8, 'r2', 'https://cdn.example/s/seg_2.ts');
    await w.settle();
    expect(w.page(7).seen.requests.map(([u]) => u)).toEqual(['https://cdn.example/s/seg_1.ts']);
    expect(w.page(8).seen.requests).toEqual([]);
  });

  it('gives up a start the background never answers, and the background lets it go too', async () => {
    const w = world();
    w.open(7);
    await w.settle();
    const contains = Promise.withResolvers<boolean>();
    w.faults.contains = contains.promise;
    await w.ask(7);
    expect(w.status(7).phase).toBe('starting');
    w.advance(START_TIMEOUT_MS + 1);
    expect(w.status(7).phase).toBe('none');
    contains.resolve(true);
    await w.settle();
    // The late yes reached the page after it gave up; its "stop" reached the background after the yes.
    expect([w.status(7).net, w.service.watching(7)]).toEqual([null, null]);
  });

  it('keeps the worker running exactly while some network watch runs, whatever the tabs do (36)', async () => {
    const w = world();
    await watching(w, 7);
    expect(w.awake.on).toBe(true);
    await watching(w, 8);
    w.tell(7, { type: STOP_WATCH });
    await w.settle();
    expect(w.awake.on).toBe(true);
    w.navigate(8);
    await w.settle();
    expect(w.awake.on).toBe(false);
    // The page sends nothing to keep it: an hour of quiet on the page is no message on its port.
    await watching(w, 9);
    const pair = w.page(9).pairs.at(-1)!;
    await w.settle();
    w.advance(60 * 60_000);
    expect(pair.queued()).toBe(0);
    expect([w.status(9).phase, w.awake.on]).toEqual(['on', true]);
  });
});

describe('a network watch lives only as long as its port', () => {
  it('ends when the service worker stops; the video watch goes on and nothing comes back by itself (35)', async () => {
    const w = world();
    await watching(w, 7);
    w.restart();
    expect([w.status(7).phase, w.status(7).net, w.page(7).seen.running]).toEqual(['ended', null, true]);
    expect(w.status(7).endedAt).toBe(w.clock());
    // The page's next reading opens a new port, for the video watch only.
    w.page(7).control.again();
    await w.settle();
    w.request(7, 'm1', 'https://cdn.example/live/a.m3u8');
    await w.settle();
    await w.later();
    expect([w.fetched.length, w.posted.length, w.service.watching(7)]).toEqual([0, 0, null]);
    // Started again by the person: a new watch.
    await w.ask(7);
    expect(w.service.watching(7)?.id).toBe('w2');
  });

  it('fetches nothing after a grant given again, until the person asks again (32.1)', async () => {
    const w = world();
    await watching(w, 7);
    w.granted.delete(P[1]!);
    await w.service.revoked();
    w.granted.add(P[1]!);
    w.service.granted();
    await w.settle();
    w.request(7, 'm1', 'https://cdn.example/live/a.m3u8');
    await w.settle();
    await w.later();
    expect([w.fetched.length, w.status(7).phase, w.service.watching(7)]).toEqual([0, 'ended', null]);
  });

  it("ends every tab's watch at once when a grant is taken back, however slowly one page reads its port (33.1)", async () => {
    const w = world();
    await watching(w, 7);
    await watching(w, 8);
    w.granted.delete(P[1]!);
    await w.service.revoked();
    // Neither page has read the end yet; the background passes on nothing for either.
    expect([w.service.watching(7), w.service.watching(8)]).toEqual([null, null]);
    w.request(8, 'm1', 'https://site.example/live/a.m3u8');
    await microtasks();
    await w.later();
    expect([w.fetched.length, w.posted.length]).toEqual([0, 0]);
    await w.settle();
    expect([w.status(7).phase, w.status(8).phase]).toEqual(['ended', 'ended']);
  });

  it('cancels the copies being fetched and drops those waiting when the port drops', async () => {
    const w = world();
    await watching(w, 7);
    for (let i = 0; i < 6; i += 1) w.request(7, `m${i}`, `https://cdn.example/live/${i}.m3u8`);
    await microtasks();
    expect(w.fetched.length).toBe(4);
    w.restart();
    await w.later();
    expect([w.aborted.length, w.fetched.length, w.posted.length]).toEqual([4, 4, 0]);
  });

  it('starts no watch on a port that dropped while Chrome was asked', async () => {
    const w = world();
    w.open(7);
    await w.settle();
    const contains = Promise.withResolvers<boolean>();
    w.faults.contains = contains.promise;
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(7, { type: NET_ANSWER, granted: true });
    await w.settle();
    const old = w.service;
    w.restart();
    contains.resolve(true);
    await microtasks();
    expect([old.watching(7), w.status(7).net]).toEqual([null, null]);
  });
});

describe('stopping, and pages that go', () => {
  it('stops on the page itself, and the background lets go of everything for it', async () => {
    const w = world();
    await watching(w, 7);
    w.page(7).seen.failed = 4;
    w.page(7).control.again();
    await w.settle();
    expect(w.badges.get(7)).toBe('!');
    expect(w.tell(7, { type: STOP_WATCH })).toBe(true);
    expect([w.status(7).stopped, w.page(7).seen.running, w.service.watching(7), w.badges.get(7)]).toEqual([true, false, null, '']);
    // A stopped page sends nothing, takes no network watch, and stays stopped when the popup injects it again.
    w.page(7).control.again();
    w.tell(7, { type: NET_ASK, patterns: P });
    await w.settle();
    expect([w.status(7).phase, w.badges.get(7)]).toEqual(['none', '']);
    expect(w.tell(7, { type: RESUME_WATCH })).toBe(true);
    expect([w.status(7).stopped, w.page(7).seen.running]).toEqual([false, true]);
  });

  it("keeps the new page's mark whatever the old page sent before it went (34.2)", async () => {
    const w = world();
    const old = w.open(7);
    old.seen.bad = true;
    old.control.again();
    // The old page stops, its answer and readings still on their way, and the tab loads another page.
    old.control.handle({ type: STOP_WATCH });
    const page = w.navigate(7);
    page.seen.bad = true;
    page.control.again();
    await w.settle();
    expect(w.badges.get(7)).toBe('!');
    page.control.again();
    await w.settle();
    expect(w.badges.get(7)).toBe('!');
  });

  it('ends the network watch of a page that goes, and starts none on the next', async () => {
    const w = world();
    await watching(w, 7);
    w.navigate(7);
    await w.settle();
    expect([w.service.watching(7), w.status(7).phase]).toEqual([null, 'none']);
  });

  it('answers the popup what it holds', async () => {
    const w = world();
    await watching(w, 7);
    expect(w.tell(7, { type: WATCH_STATUS })).toMatchObject({ stopped: false, phase: 'on', net: { id: 'w1', patterns: P } });
  });
});

describe('whatever happens, in whatever order', () => {
  // Seeded runs of the person's acts, Chrome's grants, workers stopping, pages going, ports dropping and
  // messages held back; whenever every message has arrived, the background watches exactly what each page does.
  const seeds = Array.from({ length: 150 }, (_, i) => i + 1);
  for (const seed of seeds) {
    it(`run ${seed}`, async () => {
      let x = seed * 2654435761;
      const rand = (n: number) => {
        x = (x * 1103515245 + 12345) % 2 ** 31;
        return x % n;
      };
      const w = world();
      const tabs = [1, 2];
      for (const t of tabs) w.open(t);
      let req = 0;
      // The person's last word on each tab's network watch, and whether something since may have ended a yes.
      const said = new Map<number, 'yes' | 'no' | null>();
      const spoiled = new Set<number>();
      const spoilAll = () => tabs.forEach((tab) => spoiled.add(tab));
      for (let k = 0; k < 80; k += 1) {
        const t = tabs[rand(tabs.length)]!;
        switch (rand(15)) {
          case 0:
            if (w.tell(t, { type: NET_ASK, patterns: P }) === true) said.set(t, null);
            break;
          case 1: {
            const yes = rand(3) > 0;
            // Chrome says yes only with the sites granted.
            const answered = w.tell(t, { type: NET_ANSWER, granted: yes && P.every((p) => w.granted.has(p)) });
            if (answered === true) {
              said.set(t, yes && P.every((p) => w.granted.has(p)) ? 'yes' : 'no');
              spoiled.delete(t);
            }
            break;
          }
          case 2:
            w.tell(t, { type: STOP_WATCH });
            said.set(t, 'no');
            break;
          case 3:
            w.tell(t, { type: RESUME_WATCH });
            spoiled.add(t);
            break;
          case 4:
            if (rand(2)) {
              w.granted.delete(P[1]!);
              void w.service.revoked();
              spoilAll();
            } else {
              w.granted.add(P[1]!);
              w.service.granted();
            }
            break;
          case 5:
            w.navigate(t);
            said.set(t, null);
            break;
          case 6:
            w.restart();
            spoilAll();
            break;
          case 7:
            // One port drops (Chrome closes it for the back-forward cache, say).
            w.page(t).pairs.at(-1)?.drop();
            spoiled.add(t);
            break;
          case 8:
            w.page(t).seen.failed = rand(2) * 4;
            w.page(t).control.again();
            break;
          case 9:
            w.advance(rand(2) ? START_TIMEOUT_MS + 1 : ASK_TTL_MS + 1);
            spoilAll();
            break;
          case 11:
            // Chrome grants some other site (another tab's prompt, say).
            w.service.granted();
            break;
          case 10:
            // Only some messages arrive for now.
            for (const p of w.page(t).pairs) if (rand(2)) p.step();
            await microtasks();
            break;
          default:
            w.request(t, `q${(req += 1)}`, rand(2) ? `https://cdn.example/l/${req}.m3u8` : `https://cdn.example/s/seg_${req}.ts`, w.clock() + rand(20) - 10);
        }
        if (rand(3) === 0) {
          await w.settle();
          await w.later(8);
          await w.settle();
          for (const tab of tabs) {
            const s = w.status(tab);
            const here = w.service.watching(tab);
            // The background watches a tab's network exactly when its page now does, never on a stopped page.
            expect(here?.id ?? null).toBe(s.net?.id ?? null);
            if (s.stopped) expect(s.net).toBeNull();
            // A watch running here has its sites granted, once Chrome's change was taken in.
            if (here) expect(here.patterns.every((p) => w.granted.has(p))).toBe(true);
            // The mark follows the page's latest reading under the watch running now.
            if (w.badges.has(tab) && !s.stopped && s.report) expect(w.badges.get(tab)).toBe(badgeOf(here?.id ?? null, s.report).text);
          }
          for (const tab of tabs) {
            // After the person's no, nothing watches the tab's network, here or on the page (37.1).
            if (said.get(tab) === 'no') expect([w.status(tab).net, w.service.watching(tab)]).toEqual([null, null]);
            // After Chrome's yes, with nothing since that could end it, the tab's network is watched (37.2).
            if (said.get(tab) === 'yes' && !spoiled.has(tab)) expect(w.status(tab).phase).toBe('on');
          }
          // The worker is kept running exactly while some network watch runs.
          expect(w.awake.on).toBe(tabs.some((tab) => w.service.watching(tab) !== null));
        }
      }
    });
  }
});

describe('Chrome changes permissions while a watch starts (36)', () => {
  it('does not start on an answer that a revoke overtook: no copy, nothing passed on (36.2)', async () => {
    const w = world();
    w.open(7);
    await w.settle();
    const first = Promise.withResolvers<boolean>();
    w.faults.contains = first.promise;
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(7, { type: NET_ANSWER, granted: true });
    await w.settle();
    // The CDN is taken back while Chrome's answer from before is on its way.
    w.granted.delete(P[1]!);
    w.faults.contains = null;
    await w.service.revoked();
    first.resolve(true);
    await w.settle();
    w.request(7, 'r1', 'https://site.example/live.m3u8');
    await w.later(30);
    await w.settle();
    expect([w.status(7).phase, w.status(7).net, w.service.watching(7)]).toEqual(['denied', null, null]);
    expect([w.fetched.length, w.posted.length]).toEqual([0, 0]);
  });

  it('starts on an answer that a grant overtook, once checked again', async () => {
    const w = world();
    w.granted.delete(P[1]!);
    w.open(7);
    await w.settle();
    const first = Promise.withResolvers<boolean>();
    w.faults.contains = first.promise;
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(7, { type: NET_ANSWER, granted: true });
    await w.settle();
    w.granted.add(P[1]!);
    w.faults.contains = null;
    w.service.granted();
    first.resolve(false);
    await w.settle();
    expect([w.status(7).phase, w.service.watching(7)?.id]).toEqual(['on', w.status(7).net?.id]);
  });

  it('keeps the ask open through a grant of other sites, and starts on the grant it waited for (36.3)', async () => {
    const w = world();
    w.granted.delete(P[1]!);
    w.open(7);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    // Another site is granted (another tab's prompt, say): not this ask's sites.
    w.service.granted();
    await w.settle();
    expect(w.status(7).phase).toBe('asking');
    w.granted.add(P[1]!);
    w.service.granted();
    await w.settle();
    // Started by the grant, the ask still the person's to answer: their yes keeps the watch (a no would end it).
    expect(w.tell(7, { type: NET_ANSWER, granted: true })).toBe(true);
    expect([w.status(7).phase, w.service.watching(7)?.id]).toEqual(['on', w.status(7).net?.id]);
  });

  it('keeps the ask open when Chrome says yes before the background sees the grant', async () => {
    const w = world();
    w.granted.delete(P[1]!);
    w.open(7);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.service.granted();
    await w.settle();
    w.granted.add(P[1]!);
    expect(w.tell(7, { type: NET_ANSWER, granted: true })).toBe(true);
    await w.settle();
    expect(w.status(7).phase).toBe('on');
  });

  it('ends the ask on a no, and on its time running out', async () => {
    const w = world();
    w.granted.delete(P[1]!);
    w.open(7);
    w.open(8);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(8, { type: NET_ASK, patterns: P });
    w.tell(7, { type: NET_ANSWER, granted: false });
    w.advance(ASK_TTL_MS + 1);
    w.granted.add(P[1]!);
    w.service.granted();
    await w.settle();
    expect([w.status(7).phase, w.status(8).phase, w.service.watching(7), w.service.watching(8)]).toEqual(['denied', 'none', null, null]);
  });

  it('gives each of two tabs what Chrome granted it, whichever grant comes first', async () => {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      const w = world();
      const sites = [['https://a.example/*'], ['https://b.example/*']];
      w.open(1);
      w.open(2);
      await w.settle();
      w.tell(1, { type: NET_ASK, patterns: sites[0] });
      w.tell(2, { type: NET_ASK, patterns: sites[1] });
      const [first] = order as [number, number];
      // Only one tab's sites are granted; the other person closes the prompt later.
      w.granted.add(sites[first]![0]!);
      w.service.granted();
      await w.settle();
      w.tell(first + 1, { type: NET_ANSWER, granted: true });
      w.tell(2 - first, { type: NET_ANSWER, granted: false });
      await w.settle();
      expect(w.status(first + 1).phase).toBe('on');
      expect(w.status(2 - first).phase).toBe('denied');
      expect(w.service.watching(2 - first)).toBeNull();
    }
  });
});

describe('what the background keeps of a reading (36.4)', () => {
  it('keeps only what the toolbar mark needs', async () => {
    const w = world();
    const id = await watching(w, 7);
    w.page(7).seen.failed = 4;
    w.page(7).control.again();
    await w.settle();
    expect(w.service.reading(7)).toEqual({ video: true, state: 'ok', network: { state: 'bad', watch: id } });
    expect(w.badges.get(7)).toBe('!');
  });
});

describe("a start's answer is judged against the person's latest decision (37)", () => {
  /** The page asks with the CDN not granted; a grant for another site makes it send a start, which reaches the background. */
  async function startOnOtherGrant(w: ReturnType<typeof world>) {
    w.granted.delete(P[1]!);
    w.open(7);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.service.granted();
    const pair = w.page(7).pairs.at(-1)!;
    pair.step(); // the grant to the page: it sends its start
    return pair;
  }

  it('starts nothing after a no, even when the sites are granted another way while the start waits (37.1)', async () => {
    const w = world();
    await startOnOtherGrant(w);
    w.tell(7, { type: NET_ANSWER, granted: false });
    w.granted.add(P[1]!);
    await w.settle();
    w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
    await w.later(30);
    await w.settle();
    expect([w.status(7).phase, w.status(7).net, w.service.watching(7)]).toEqual(['denied', null, null]);
    expect([w.fetched.length, w.posted.length]).toEqual([0, 0]);
  });

  it("starts after Chrome's yes whether the earlier check's no arrives before or after it (37.2)", async () => {
    for (const refusalFirst of [true, false]) {
      const w = world();
      const pair = await startOnOtherGrant(w);
      pair.step(); // the start to the background, which finds the CDN not granted
      await w.later(5);
      if (refusalFirst) await w.settle();
      w.granted.add(P[1]!);
      w.service.granted();
      w.tell(7, { type: NET_ANSWER, granted: true });
      await w.settle();
      w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
      await w.later(30);
      await w.settle();
      expect([w.status(7).phase, w.service.watching(7)?.id]).toEqual(['on', w.status(7).net?.id]);
      expect([w.fetched.length, w.posted.length]).toEqual([1, 1]);
    }
  });
});

describe('a start is a transaction that never outlives the ask (38)', () => {
  it("aborts a start still being checked when an unanswered ask runs out, whatever Chrome grants after (38.1)", async () => {
    const w = world();
    w.granted.delete(P[1]!);
    w.open(7);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.advance(ASK_TTL_MS - 100);
    const held = Promise.withResolvers<boolean>();
    w.faults.contains = held.promise;
    // A grant for another site, just before the ask runs out: the page begins a start, and Chrome's check hangs.
    w.service.granted();
    await w.settle();
    expect(w.status(7).phase).toBe('starting');
    w.advance(101);
    w.granted.add(P[1]!);
    w.faults.contains = null;
    w.service.granted();
    held.resolve(false);
    await w.settle();
    w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
    await w.later(30);
    await w.settle();
    expect([w.status(7).phase, w.status(7).net, w.service.watching(7)]).toEqual(['none', null, null]);
    expect([w.fetched.length, w.posted.length]).toEqual([0, 0]);
  });

  it("finishes a start Chrome said yes to before the ask's time ran out", async () => {
    const w = world();
    w.open(7);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.advance(ASK_TTL_MS - 100);
    const held = Promise.withResolvers<boolean>();
    w.faults.contains = held.promise;
    w.tell(7, { type: NET_ANSWER, granted: true });
    await w.settle();
    w.advance(101);
    w.faults.contains = null;
    held.resolve(true);
    await w.settle();
    w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
    await w.later(30);
    await w.settle();
    expect([w.status(7).phase, w.service.watching(7)?.id]).toEqual(['on', w.status(7).net?.id]);
    expect([w.fetched.length, w.posted.length]).toEqual([1, 1]);
  });

  it('forgets no abort however many starts time out while the first check hangs, and takes no more than a few at once (38.2)', async () => {
    const w = world();
    w.open(7);
    await w.settle();
    const held = Promise.withResolvers<boolean>();
    w.faults.contains = held.promise;
    for (let i = 0; i < 18; i += 1) {
      w.tell(7, { type: NET_ASK, patterns: P });
      w.tell(7, { type: NET_ANSWER, granted: true });
      await w.settle();
      w.advance(START_TIMEOUT_MS + 1);
      await w.settle();
    }
    held.resolve(true);
    await w.settle();
    w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
    await w.later(30);
    await w.settle();
    // Starts beyond the few taken at once were refused; none of the aborted ones began.
    expect([w.status(7).phase === 'on', w.status(7).net, w.service.watching(7)]).toEqual([false, null, null]);
    expect([w.fetched.length, w.posted.length]).toEqual([0, 0]);
    // Once the checks are back, the person can start it again.
    await w.ask(7);
    expect([w.status(7).phase, w.service.watching(7)?.id]).toEqual(['on', w.status(7).net?.id]);
  });

  it('keeps the requests of a start until it is committed, and passes on none of an aborted one', async () => {
    for (const commit of [true, false]) {
      const w = world();
      w.open(7);
      await w.settle();
      w.tell(7, { type: NET_ASK, patterns: P });
      w.tell(7, { type: NET_ANSWER, granted: true });
      const pair = w.page(7).pairs.at(-1)!;
      pair.step(); // the start reaches the background
      await microtasks(); // Chrome's check: ready, the page not told yet
      w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
      await microtasks();
      expect([w.fetched.length, w.posted.length]).toEqual([0, 0]);
      if (!commit) w.tell(7, { type: NET_ANSWER, granted: false });
      await w.settle();
      await w.later(30);
      await w.settle();
      expect([w.fetched.length, w.posted.length]).toEqual(commit ? [1, 1] : [0, 0]);
      expect(w.page(7).seen.requests.length).toBe(commit ? 1 : 0);
    }
  });
});

describe('a start or a watch takes what it holds with it, however it ends (39)', () => {
  /** A start whose check hangs, with one of the tab's requests begun meanwhile and not finished. */
  async function startWithRequest(w: ReturnType<typeof world>) {
    w.open(7);
    await w.settle();
    w.faults.contains = new Promise<boolean>(() => undefined);
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(7, { type: NET_ANSWER, granted: true });
    await w.settle();
    w.service.tracker.beforeRequest({ requestId: 'x', url: 'https://cdn.example/l/1.m3u8', tabId: 7, timeStamp: w.clock() + 10 });
    expect(w.service.tracker.watchesOf(7)).toEqual(['w1']);
  }

  it('forgets the requests of a start that timed out, or whose port dropped (39.2)', async () => {
    for (const how of ['timeout', 'drop'] as const) {
      const w = world();
      await startWithRequest(w);
      if (how === 'timeout') w.advance(START_TIMEOUT_MS + 1);
      else w.page(7).pairs.at(-1)!.drop();
      await w.settle();
      expect([w.service.opening(7), w.service.tracker.watchesOf(7)]).toEqual([0, []]);
    }
  });

  it('forgets the requests of a start Chrome refused', async () => {
    const w = world();
    w.granted.delete(P[1]!);
    w.open(7);
    await w.settle();
    const held = Promise.withResolvers<boolean>();
    w.faults.contains = held.promise;
    w.tell(7, { type: NET_ASK, patterns: P });
    w.service.granted();
    await w.settle();
    w.service.tracker.beforeRequest({ requestId: 'x', url: 'https://cdn.example/l/1.m3u8', tabId: 7, timeStamp: w.clock() + 10 });
    w.faults.contains = null;
    held.resolve(false);
    await w.settle();
    expect([w.status(7).phase, w.service.opening(7), w.service.tracker.watchesOf(7)]).toEqual(['asking', 0, []]);
  });

  it("keeps a new watch's requests when an older start's are forgotten", async () => {
    const w = world();
    await startWithRequest(w);
    w.advance(START_TIMEOUT_MS + 1);
    w.faults.contains = null;
    await w.settle();
    await w.ask(7);
    w.service.tracker.beforeRequest({ requestId: 'y', url: 'https://cdn.example/l/2.m3u8', tabId: 7, timeStamp: w.clock() + 10 });
    expect(w.service.tracker.watchesOf(7)).toEqual([w.status(7).net!.id]);
  });

  it("counts the commit's checks with the others, so hanging ones never pile up (39.3)", async () => {
    const w = world();
    w.open(7);
    await w.settle();
    let hung = 0;
    const real = w.host.contains;
    let hold = false;
    w.host.contains = (p) => {
      if (!hold) return real(p);
      hung += 1;
      return new Promise(() => undefined);
    };
    for (let i = 0; i < 6; i += 1) {
      w.tell(7, { type: NET_ASK, patterns: P });
      w.tell(7, { type: NET_ANSWER, granted: true });
      const pair = w.page(7).pairs.at(-1)!;
      pair.stepTo('hub'); // the start is checked: ready
      await microtasks();
      void w.service.revoked();
      hold = true;
      pair.stepTo('page'); // ready: the page commits
      pair.stepTo('hub'); // the commit, checked again since the revoke, hangs
      await microtasks();
      hold = false;
      w.advance(START_TIMEOUT_MS + 1);
      await w.settle();
    }
    expect(hung).toBeLessThanOrEqual(OPEN_STARTS);
    expect(w.service.checks(7)).toBeLessThanOrEqual(OPEN_STARTS);
    expect([w.status(7).net, w.service.watching(7)]).toEqual([null, null]);
  });
});

describe('playlists the page loaded before the watch are read again once it is committed', () => {
  const MASTER = 'https://cdn.example/v/master.m3u8';
  const MEDIA = 'https://cdn.example/v/720p.m3u8?tok=1';

  it('reads each once, after the commit, and passes it on as a seed', async () => {
    const w = world();
    w.seeds = [MASTER, MEDIA, 'https://elsewhere.example/x.m3u8'];
    w.open(7);
    await w.settle();
    w.tell(7, { type: NET_ASK, patterns: P });
    w.tell(7, { type: NET_ANSWER, granted: true });
    const pair = w.page(7).pairs.at(-1)!;
    pair.stepTo('hub');
    await microtasks();
    pair.stepTo('page'); // ready: the page commits
    await microtasks();
    expect(w.fetched).toEqual([]);
    await w.settle();
    await w.later(30);
    await w.settle();
    // A site the watch wasn't granted is never read.
    expect(w.fetched).toEqual([MASTER, MEDIA]);
    expect(w.page(7).seen.requests.map(([url]) => url)).toEqual([MASTER, MEDIA]);
  });

  it('reads none when the start is aborted before its commit, or the setting is off', async () => {
    for (const how of ['no', 'setting'] as const) {
      const w = world();
      w.seeds = [MASTER];
      if (how === 'setting') w.service.setting(false);
      w.open(7);
      await w.settle();
      w.tell(7, { type: NET_ASK, patterns: P });
      w.tell(7, { type: NET_ANSWER, granted: true });
      if (how === 'no') {
        w.page(7).pairs.at(-1)!.stepTo('hub');
        await microtasks();
        w.tell(7, { type: NET_ANSWER, granted: false });
      }
      await w.settle();
      await w.later(30);
      await w.settle();
      expect([w.fetched, w.posted.length, w.status(7).phase]).toEqual([[], 0, how === 'no' ? 'denied' : 'on']);
    }
  });
});

describe('what each side keeps, and what each owner holds, follow the contract (40)', () => {
  const TOKEN = 'token=DEMO';
  const MASTER = `https://cdn.example/v/master.m3u8?${TOKEN}`;

  it('keeps of a watch only its kept fields, on the page, in the popup and here; a seed is read once and kept nowhere (40.2)', async () => {
    for (const refetch of [true, false]) {
      const w = world();
      if (!refetch) w.service.setting(false);
      w.seeds = [MASTER, `https://outside.example/a.mpd?${TOKEN}`];
      w.open(7);
      await w.settle();
      await w.ask(7);
      await w.later(30);
      await w.settle();
      const status = w.status(7);
      expect(Object.keys(status.net!).sort()).toEqual([...KEPT_WATCH_FIELDS].sort());
      expect(Object.keys(w.service.watching(7)!).sort()).toEqual([...KEPT_WATCH_FIELDS].sort());
      const kept = JSON.stringify({ net: status.net, here: w.service.holding(7), popup: w.tell(7, { type: WATCH_STATUS }) });
      expect(kept).not.toContain(TOKEN);
      expect(w.fetched).toEqual(refetch ? [MASTER] : []);
    }
  });

  it('chooses the seed among the playlists on the sites asked for, so others never crowd them out (40.3)', async () => {
    const w = world();
    w.seeds = [...Array.from({ length: 8 }, (_, i) => `https://outside.example/${i}.mpd`), 'https://cdn.example/v/master.m3u8'];
    w.open(7);
    await w.settle();
    await w.ask(7);
    await w.later(30);
    await w.settle();
    expect(w.fetched).toEqual(['https://cdn.example/v/master.m3u8']);
  });

  it("checks a running watch once at a time after revokes, counted with the port's other checks (40.4)", async () => {
    const w = world();
    w.open(7);
    await w.settle();
    await w.ask(7);
    let asked = 0;
    const answer = Promise.withResolvers<boolean>();
    w.host.contains = () => {
      asked += 1;
      return answer.promise;
    };
    const revokes = Array.from({ length: 6 }, () => w.service.revoked());
    await microtasks();
    expect([asked, w.service.checks(7)]).toEqual([1, 1]);
    // Revokes that came while it was checked make one check more after it, for the latest.
    answer.resolve(true);
    await microtasks();
    expect(asked).toBe(2);
    await Promise.all(revokes);
    expect([w.service.checks(7), w.status(7).phase]).toEqual([0, 'on']);
  });

  it('ends a watch that a revoke cannot check (no room), rather than keep it unchecked', async () => {
    const w = world();
    w.open(7);
    await w.settle();
    await w.ask(7);
    w.host.contains = () => new Promise(() => undefined);
    // Starts the page made fill the port's room with checks that hang.
    for (let i = 0; i < RESOURCES.check.limit; i += 1) void w.service.revoked();
    await microtasks();
    expect(w.service.checks(7)).toBe(1);
  });

  /** Ways a start or a watch ends; after each, the tab's port holds nothing of it, kind by kind (RESOURCES). */
  // [how, whether it ends a running watch too (a no and a start's time limit end only a start)]
  const endings: Array<[string, boolean, (w: ReturnType<typeof world>) => Promise<void>]> = [
    ['no', false, async (w) => void w.tell(7, { type: NET_ANSWER, granted: false })],
    ['timeout', false, async (w) => w.advance(START_TIMEOUT_MS + 1)],
    ['stop', true, async (w) => void w.tell(7, { type: STOP_WATCH })],
    ['port drop', true, async (w) => w.page(7).pairs.at(-1)!.drop()],
    ['revoke', true, async (w) => {
      w.granted.delete(P[1]!);
      await w.service.revoked();
    }],
  ];
  for (const [how, running, finish] of endings) {
    it(`holds nothing of a start or a watch once it ends (${how})`, async () => {
      for (const committed of running ? [false, true] : [false]) {
        const w = world();
        w.seeds = [MASTER];
        w.open(7);
        await w.settle();
        const answer = Promise.withResolvers<boolean>();
        if (!committed) w.faults.contains = answer.promise;
        w.tell(7, { type: NET_ASK, patterns: P });
        w.tell(7, { type: NET_ANSWER, granted: true });
        await w.settle();
        w.service.tracker.beforeRequest({ requestId: 'x', url: 'https://cdn.example/l/1.m3u8', tabId: 7, timeStamp: w.clock() + 10 });
        await finish(w);
        w.faults.contains = null;
        answer.resolve(true);
        await w.settle();
        await w.later(30);
        await w.settle();
        const held = w.service.holding(7);
        const by: Record<keyof typeof RESOURCES, number> = {
          check: held.check,
          tracked: held.tracked.length,
          held: held.starts.reduce((n, s) => n + s.held, 0),
          seed: held.starts.reduce((n, s) => n + s.seed, 0),
          copy: 0,
        };
        expect([w.status(7).net, held.net, held.starts]).toEqual([null, null, []]);
        for (const kind of Object.keys(RESOURCES) as Array<keyof typeof RESOURCES>) expect([kind, by[kind]]).toEqual([kind, 0]);
      }
    });
  }
});

describe('a no to the prompt ends a watch that a grant made elsewhere started first', () => {
  it('ends the watch, on both sides, when the person then says no; a yes keeps it', async () => {
    for (const yes of [false, true]) {
      const w = world();
      w.granted.delete(P[1]!);
      w.open(7);
      await w.settle();
      w.tell(7, { type: NET_ASK, patterns: P });
      // The sites are granted in another tab while this popup's prompt is still open: the watch starts.
      w.granted.add(P[1]!);
      w.service.granted();
      await w.settle();
      expect(w.status(7).phase).toBe('on');
      w.tell(7, { type: NET_ANSWER, granted: yes });
      await w.settle();
      w.request(7, 'r1', 'https://cdn.example/l/1.m3u8');
      await w.later(30);
      await w.settle();
      if (yes) expect([w.status(7).phase, w.service.watching(7)?.id]).toEqual(['on', w.status(7).net?.id]);
      else {
        expect([w.status(7).phase, w.status(7).net, w.service.watching(7)]).toEqual(['denied', null, null]);
        expect(w.posted.length).toBe(0);
      }
    }
  });
});
