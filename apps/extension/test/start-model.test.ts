import { describe, expect, it } from 'vitest';
import { WatchService, type HubPort, type WatchHost } from '../src/lib/watch-service';
import { ASK_TTL_MS, PageControl, START_TIMEOUT_MS, type Watching } from '../src/lib/page-control';
import { KEPT_WATCH_FIELDS, NET_ANSWER, NET_ASK, RESOURCES, STOP_WATCH } from '../src/lib/net-watch';
import type { PageReport } from '../src/lib/page-report';
import { fakePair, type FakePair } from './ports';

/**
 * A bounded model check of starting a network watch (EVALUATION 38): one tab,
 * the real PageControl and WatchService, and every order of the events below
 * up to a few steps, each message and each answer from Chrome delivered as a
 * step of its own. After each order, everything on its way is delivered, and
 * the four rules of the start's transaction are checked:
 *
 * 1. Nothing is passed on or fetched before the page commits the start.
 * 2. A watch runs only from a committed start, on both sides alike.
 * 3. The outcome follows the person's last word.
 * 4. A start ends: nothing is left half begun, and what it held goes with it
 *    (requests on their way, Chrome checks), kind by kind (RESOURCES).
 * 5. Each side keeps of a watch only its kept fields: a seed (with a signed
 *    address) is read once and kept nowhere, and Chrome checks never exceed
 *    the port's limit, at any step.
 *
 * A request of the tab can begin and end at any step too, also while a
 * start is being checked or is ready, and a final request after everything
 * settled is passed on and fetched exactly once while a watch runs, and
 * never otherwise.
 */

const P = ['https://site.example/*', 'https://cdn.example/*'];
const CDN = P[1]!;

const reading: PageReport = { page: 'https://site.example/', video: true, state: 'ok', findings: [], figures: null, network: null };

const microtasks = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

type Act = 'ask' | 'yes' | 'no' | 'grantCdn' | 'revoke' | 'revokeOther' | 'other' | 'check' | 'toHub' | 'toPage' | 'timeout' | 'ttl' | 'stop' | 'drop' | 'reqBegin' | 'reqEnd';
const TOKEN = 'token=DEMO';

/** The person's last word on the watch, and whether anything since may have ended a yes. */
interface Word {
  said: 'yes' | 'no' | 'stop' | null;
  asked: boolean;
  spoiled: boolean;
}

function model(cdnGranted: boolean) {
  const granted = new Set<string>(cdnGranted ? P : [P[0]!]);
  const checks: Array<{ patterns: string[]; resolve: (v: boolean) => void }> = [];
  const committed = new Set<string>();
  const broken: string[] = [];
  let now = 1_000_000;
  let ids = 0;
  const timers: Array<{ at: number; fn: () => void; dead: boolean }> = [];
  let pair: FakePair | null = null;
  const pairs: FakePair[] = [];
  let fetched = 0;
  let posted = 0;
  let service!: WatchService;
  const host: WatchHost = {
    awake: () => undefined,
    setting: async () => undefined,
    contains: (patterns) => new Promise((resolve) => checks.push({ patterns, resolve })),
    badge: async () => undefined,
    fetchText: () => {
      fetched += 1;
      // Rule 1: the background fetches only for a start the page committed.
      const id = service.watching(7)?.id;
      if (!id || !committed.has(id)) broken.push(`fetch for ${id ?? 'nothing'} not committed`);
      return Promise.resolve('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg_1.ts\n');
    },
  };
  service = new WatchService(host);
  const seen = { net: null as string | null };
  const watching = (): Watching => ({
    startNetwork: (id) => void (seen.net = id),
    endNetwork: () => void (seen.net = null),
    addRequest: () => undefined,
    current: () => reading,
    report: () => control.send(reading),
    stop: () => void (seen.net = null),
  });
  const control: PageControl = new PageControl(watching, {
    connect: () => {
      const p = fakePair();
      const hubPost = p.hub.postMessage.bind(p.hub);
      p.hub.postMessage = (m: unknown) => {
        const x = m as { type: string; watch?: string };
        // Rule 1: nothing is passed on for a start the page didn't commit.
        if (x.type === 'request') {
          posted += 1;
          if (!committed.has(x.watch!)) broken.push(`request for ${x.watch} not committed`);
        }
        hubPost(m);
      };
      const pagePost = p.page.postMessage.bind(p.page);
      p.page.postMessage = (m: unknown) => {
        const x = m as { type: string; id?: string };
        if (x.type === 'netCommit') committed.add(x.id!);
        pagePost(m);
      };
      service.connect(p.hub as unknown as HubPort, 7);
      pair = p;
      pairs.push(p);
      return p.page;
    },
    now: () => now,
    newId: () => `w${(ids += 1)}`,
    // A playlist the page loaded before: read again only once a start is committed (rule 1 covers it).
    manifests: () => [`https://outside.example/a.mpd?${TOKEN}`, `https://cdn.example/master.m3u8?${TOKEN}`],
    after: (ms, fn) => {
      const t = { at: now + ms, fn, dead: false };
      timers.push(t);
      return () => void (t.dead = true);
    },
  });
  control.again();
  const word: Word = { said: null, asked: false, spoiled: false };
  const used = new Set<Act>();
  let asks = 0;
  const open: string[] = [];
  let reqs = 0;
  const advance = (ms: number) => {
    now += ms;
    for (const t of [...timers]) if (!t.dead && t.at <= now) ((t.dead = true), t.fn());
  };
  const answer = () => {
    const c = checks.shift();
    c?.resolve(c.patterns.every((p) => granted.has(p)));
  };

  const m = {
    broken,
    enabled(): Act[] {
      const out: Act[] = [];
      const once = (a: Act) => !used.has(a) && out.push(a);
      // The person asks, and may ask once more after an answer.
      if (!word.asked || (word.said !== null && asks < 2)) out.push('ask');
      if (word.asked && word.said === null) {
        // Chrome's prompt says yes only with the sites granted, and once per ask.
        if (granted.has(CDN)) out.push('yes');
        out.push('no');
      }
      if (granted.has(CDN)) once('revoke');
      else once('grantCdn');
      once('other');
      once('revokeOther');
      if (checks.length) out.push('check');
      if (pair?.queuedTo('hub')) out.push('toHub');
      if (pair?.queuedTo('page')) out.push('toPage');
      once('timeout');
      once('ttl');
      once('stop');
      once('drop');
      once('reqBegin');
      if (open.length) out.push('reqEnd');
      return out;
    },
    async act(a: Act): Promise<void> {
      used.add(a);
      switch (a) {
        case 'ask':
          asks += 1;
          // A page that refuses the ask (stopped, say) owes nothing to the answer that follows.
          word.spoiled = control.handle({ type: NET_ASK, patterns: P })?.answer !== true;
          word.asked = true;
          if (word.said !== 'stop') word.said = null;
          break;
        case 'yes':
          control.handle({ type: NET_ANSWER, granted: true });
          word.said = 'yes';
          break;
        case 'no':
          control.handle({ type: NET_ANSWER, granted: false });
          word.said = 'no';
          break;
        case 'grantCdn':
          granted.add(CDN);
          service.granted();
          break;
        case 'revoke':
          granted.delete(CDN);
          void service.revoked();
          word.spoiled = true;
          break;
        case 'other':
          service.granted();
          break;
        case 'revokeOther':
          // Chrome takes back some other site: every watch is checked again.
          void service.revoked();
          break;
        case 'check':
          answer();
          break;
        case 'toHub':
          pair?.stepTo('hub');
          break;
        case 'toPage':
          pair?.stepTo('page');
          break;
        case 'timeout':
          advance(START_TIMEOUT_MS + 1);
          word.spoiled = true;
          break;
        case 'ttl':
          advance(ASK_TTL_MS + 1);
          word.spoiled = true;
          break;
        case 'stop':
          control.handle({ type: STOP_WATCH });
          word.said = 'stop';
          break;
        case 'drop':
          pair?.drop();
          word.spoiled = true;
          break;
        case 'reqBegin': {
          // A playlist request begins now, and ends at a later step.
          const id = `q${(reqs += 1)}`;
          open.push(id);
          const base = { requestId: id, url: `https://cdn.example/l/${reqs}.m3u8`, tabId: 7, timeStamp: now + 1 };
          service.tracker.beforeRequest(base);
          service.tracker.headersReceived({ ...base, timeStamp: now + 2, statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/vnd.apple.mpegurl' }] });
          break;
        }
        case 'reqEnd': {
          const id = open.shift()!;
          service.tracker.completed({ requestId: id, url: '', tabId: 7, timeStamp: now + 3, statusCode: 200, fromCache: false });
          break;
        }
      }
      await microtasks();
      // Rule 5: at no step does a port run more Chrome checks than it may.
      if (service.checks(7) > RESOURCES.check.limit) broken.push(`${service.checks(7)} checks at once after ${a}`);
    },
    /** Everything on its way is delivered, and Chrome answers every check, until nothing moves. */
    async settle(): Promise<void> {
      for (let i = 0; i < 200; i += 1) {
        let moved = false;
        for (const p of pairs) while (p.step()) moved = true;
        while (checks.length) {
          answer();
          moved = true;
        }
        await microtasks();
        if (!moved && !pairs.some((p) => p.queued()) && !checks.length) return;
      }
      broken.push('never settled');
    },
    /** A playlist request in the tab, as webRequest reports it. */
    async request(): Promise<void> {
      const base = { requestId: 'final', url: 'https://cdn.example/final.m3u8', tabId: 7, timeStamp: now + 10 };
      service.tracker.beforeRequest(base);
      service.tracker.headersReceived({ ...base, timeStamp: now + 20, statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/vnd.apple.mpegurl' }] });
      service.tracker.completed({ ...base, timeStamp: now + 30, statusCode: 200, fromCache: false });
      await microtasks();
      await m.settle();
    },
    check(path: string): void {
      const s = control.status();
      const here = service.watching(7);
      const fail = (why: string) => broken.push(`${why} after ${path}: page ${s.phase} ${s.net?.id ?? '-'}, background ${here?.id ?? '-'}`);
      // Rule 2: a watch runs only from a committed start, on both sides alike.
      if ((here?.id ?? null) !== (s.net?.id ?? null)) fail('sides differ');
      if (s.net && !committed.has(s.net.id)) fail('watch never committed');
      if (s.net && !s.net.patterns.every((p) => granted.has(p))) fail('watch without its sites');
      // Rule 3: the outcome follows the person's last word.
      if ((word.said === 'no' || word.said === 'stop') && (s.net || here)) fail(`watching after ${word.said}`);
      if (word.said === 'yes' && !word.spoiled && granted.has(CDN) && s.phase !== 'on') fail('not watching after yes');
      // Rule 4: nothing left half begun.
      if (s.phase === 'starting') fail('start left open');
      if (service.opening(7)) fail('background start left open');
      if (service.checks(7)) fail('Chrome check left counted');
      // Rule 5: only the kept fields, and no address of a seed, on either side.
      for (const [side, w] of [['page', s.net], ['background', here]] as const) if (w && Object.keys(w).sort().join() !== [...KEPT_WATCH_FIELDS].sort().join()) fail(`${side} keeps ${Object.keys(w).join(',')}`);
      if (JSON.stringify({ s, held: service.holding(7) }).includes(TOKEN)) fail('a seed kept');
      // A request on its way is kept only for the watch running now.
      const kept = service.tracker.watchesOf(7).filter((w) => w !== (here?.id ?? undefined));
      if (kept.length) fail(`requests kept for ${kept.join(',')}`);
    },
    counts: () => ({ fetched, posted }),
    on: () => control.status().phase === 'on',
  };
  return m;
}

async function run(cdnGranted: boolean, path: Act[]): Promise<string[]> {
  const m = model(cdnGranted);
  await m.settle();
  for (const a of path) await m.act(a);
  await m.settle();
  m.check(`${cdnGranted ? 'granted' : 'not granted'}: ${path.join(' ')}`);
  const on = m.on();
  const before = m.counts();
  await m.request();
  const after = m.counts();
  // Rule 1, again: a request after everything settled is passed on and fetched once exactly when a watch runs.
  m.check(`${path.join(' ')} + request`);
  const want = on ? 1 : 0;
  if (after.posted - before.posted !== want || after.fetched - before.fetched !== want) m.broken.push(`final request passed on ${after.posted - before.posted}, fetched ${after.fetched - before.fetched}, watching ${on}, after ${path.join(' ')}`);
  return m.broken;
}

/** Every order of enabled events up to `depth` steps, depth first; each order replayed from a fresh start. */
async function explore(cdnGranted: boolean, depth: number): Promise<{ orders: number; broken: string[] }> {
  let orders = 0;
  const broken: string[] = [];
  const walk = async (path: Act[]): Promise<void> => {
    orders += 1;
    const out = await run(cdnGranted, path);
    if (out.length) broken.push(...out.slice(0, 2));
    if (path.length === depth || broken.length > 5) return;
    const m = model(cdnGranted);
    await m.settle();
    for (const a of path) await m.act(a);
    for (const a of m.enabled()) await walk([...path, a]);
  };
  await walk([]);
  return { orders, broken };
}

describe('starting a network watch, in every order (38)', () => {
  for (const cdnGranted of [false, true]) {
    it(`keeps the start's four rules in every order of up to 6 events, sites ${cdnGranted ? '' : 'not '}granted at first`, async () => {
      const { orders, broken } = await explore(cdnGranted, Number(process.env.DEPTH ?? 6));
      expect(broken).toEqual([]);
      expect(orders).toBeGreaterThan(1000);
    }, 600_000);
  }
});
