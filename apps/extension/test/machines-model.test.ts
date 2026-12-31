import { describe, expect, it } from 'vitest';
import { KEPT_WATCH_FIELDS, RESOURCES, type HubToPage, type PageToHub } from '../src/lib/net-watch';
import { PAGE_NET, pageStep, type PageEffect, type PageInput, type PageNet } from '../src/lib/page-machine';
import { PORT_NET, portStep, type PortEffect, type PortInput, type PortNet, type Seen } from '../src/lib/port-machine';

/**
 * A model check of the two state machines themselves (page-machine.ts,
 * port-machine.ts): one tab's page and its port, the messages between them,
 * Chrome's checks and grants, timers, and the person, as one plain value.
 * Every order of the events below is tried up to DEPTH steps, each message
 * (in either direction) and each Chrome answer (in any order) a step of its
 * own. A state reached before with as many steps left isn't tried again,
 * which is what makes this deep enough to matter. The rules:
 *
 * 1. At every step, Chrome checks under way never exceed the port's limit,
 *    and each side keeps of a watch only its kept fields.
 * 2. The background runs a watch only from a start the page committed.
 * 3. Once everything on its way has arrived: both sides agree; after the
 *    person's no or stop nothing is watched; after Chrome's yes, with nothing
 *    since that could end it, the page watches; no start is left half begun.
 */

const P = ['https://site.example/*', 'https://cdn.example/*'];
const CDN = P[1]!;

type Act =
  | 'ask'
  | 'yes'
  | 'no'
  | 'grantCdn'
  | 'revokeCdn'
  | 'revokeOther'
  | 'grantOther'
  | 'check0'
  | 'check1'
  | 'toHub'
  | 'toPage'
  | 'timeout'
  | 'ttl'
  | 'stop'
  | 'resume'
  | 'drop'
  | 'navigate';

interface Pending {
  epoch: number;
  kind: 'check' | 'recheck';
  id: string;
  patterns: string[];
  seen: Seen;
}

interface World {
  page: PageNet;
  port: PortNet;
  toHub: PageToHub[];
  toPage: HubToPage[];
  pending: Pending[];
  cdn: boolean;
  permissions: number;
  revokes: number;
  ids: number;
  askTimer: number | null;
  startTimer: string | null;
  /** The port is open; each new one is a new connection, whose checks are its own. */
  open: boolean;
  epoch: number;
  /** Ids the page committed (rule 2). */
  committed: string[];
  word: { said: 'yes' | 'no' | 'stop' | null; asked: boolean; spoiled: boolean };
  used: Act[];
  asks: number;
}

const START: (cdn: boolean) => World = (cdn) => ({
  page: PAGE_NET,
  port: PORT_NET,
  toHub: [],
  toPage: [],
  pending: [],
  cdn,
  permissions: 0,
  revokes: 0,
  ids: 0,
  askTimer: null,
  startTimer: null,
  open: true,
  epoch: 0,
  committed: [],
  word: { said: null, asked: false, spoiled: false },
  used: [],
  asks: 0,
});

const ONCE: Act[] = ['grantCdn', 'revokeCdn', 'revokeOther', 'grantOther', 'timeout', 'ttl', 'stop', 'resume', 'drop', 'navigate'];

/** A copy that steps can change freely (machines' states are copied by their steps). */
const clone = (w: World): World => ({
  ...w,
  toHub: [...w.toHub],
  toPage: [...w.toPage],
  pending: [...w.pending],
  committed: [...w.committed],
  word: { ...w.word },
  used: [...w.used],
});

const checking = (w: World) => w.pending.filter((p) => p.epoch === w.epoch).length;

function pageInput(w: World, input: PageInput): boolean | undefined {
  const step = pageStep(w.page, input, {
    now: 1000 + w.ids,
    port: w.open,
    watching: !w.page.stopped,
    newId: () => `w${(w.ids += 1)}`,
    manifests: () => [],
  });
  w.page = step.state;
  for (const e of step.effects) pageEffect(w, e);
  return step.answer;
}

function pageEffect(w: World, e: PageEffect): void {
  switch (e.type) {
    case 'post':
      if (!w.open) return;
      if (e.message.type === 'netCommit') w.committed.push(e.message.id);
      w.toHub.push(e.message);
      return;
    case 'connect':
      if (w.open || w.page.stopped) return;
      w.open = true;
      w.epoch += 1;
      w.port = PORT_NET;
      return;
    case 'askTimer':
      w.askTimer = e.key;
      return;
    case 'startTimer':
      w.startTimer = e.id;
      return;
    case 'cancelAskTimer':
      w.askTimer = null;
      return;
    case 'cancelStartTimer':
      w.startTimer = null;
      return;
    default:
      return;
  }
}

function portInput(w: World, input: PortInput): void {
  const step = portStep(w.port, input, { permissions: w.permissions, revokes: w.revokes, checks: checking(w) });
  w.port = step.state;
  for (const e of step.effects) portEffect(w, e);
}

function portEffect(w: World, e: PortEffect): void {
  switch (e.type) {
    case 'post':
      if (w.open) w.toPage.push(e.message);
      return;
    case 'check':
    case 'recheck': {
      // The runner's scope gives no room past the limit: answered at once.
      if (checking(w) >= RESOURCES.check.limit) {
        if (e.type === 'check') portInput(w, { type: 'checked', id: e.id, granted: false, seen: e.seen, room: false });
        else portInput(w, { type: 'rechecked', id: e.id, granted: false });
        return;
      }
      w.pending.push({ epoch: w.epoch, kind: e.type, id: e.id, patterns: e.patterns, seen: e.type === 'check' ? e.seen : { permissions: 0, revokes: 0 } });
      return;
    }
    default:
      return;
  }
}

/** Chrome answers check `i` (in any order), as its grants stand now. */
function answer(w: World, i: number): void {
  const [p] = w.pending.splice(i, 1);
  if (!p || p.epoch !== w.epoch) return;
  const granted = p.patterns.every((x) => x !== CDN || w.cdn);
  if (p.kind === 'check') portInput(w, { type: 'checked', id: p.id, granted, seen: p.seen, room: true });
  else portInput(w, { type: 'rechecked', id: p.id, granted });
}

function toHub(w: World): void {
  const m = w.toHub.shift();
  if (!m) return;
  if (m.type === 'net') portInput(w, { type: 'begin', order: m.order });
  else if (m.type === 'netCommit') portInput(w, { type: 'commit', id: m.id });
  else if (m.type === 'netStop') portInput(w, { type: 'abort', id: m.id });
}

function toPage(w: World): void {
  const m = w.toPage.shift();
  if (!m || m.type === 'request') return;
  pageInput(w, { type: 'hub', message: m });
}

/** The port drops: messages on their way are lost, the page is told, and the background starts again empty. */
function drop(w: World): void {
  if (!w.open) return;
  w.open = false;
  w.toHub = [];
  w.toPage = [];
  w.port = PORT_NET;
  pageInput(w, { type: 'lost' });
}

function enabled(w: World): Act[] {
  const out: Act[] = [];
  const once = (a: Act) => !w.used.includes(a) && out.push(a);
  if (!w.word.asked || (w.word.said !== null && w.asks < 2)) out.push('ask');
  if (w.word.asked && w.word.said === null) {
    if (w.cdn) out.push('yes');
    out.push('no');
  }
  if (w.cdn) once('revokeCdn');
  else once('grantCdn');
  once('revokeOther');
  once('grantOther');
  if (w.pending.length) out.push('check0');
  if (w.pending.length > 1) out.push('check1');
  if (w.toHub.length) out.push('toHub');
  if (w.toPage.length) out.push('toPage');
  if (w.startTimer !== null) once('timeout');
  if (w.askTimer !== null) once('ttl');
  once('stop');
  if (w.page.stopped) once('resume');
  once('drop');
  once('navigate');
  return out;
}

function act(w: World, a: Act): void {
  if (ONCE.includes(a)) w.used.push(a);
  switch (a) {
    case 'ask':
      w.asks += 1;
      w.word.spoiled = pageInput(w, { type: 'ask', patterns: P }) !== true;
      w.word.asked = true;
      if (w.word.said !== 'stop') w.word.said = null;
      return;
    // Chrome's answer counts as the person's word when the page took it (an ask it still holds).
    case 'yes':
      if (pageInput(w, { type: 'answer', granted: true }) === true) w.word.said = 'yes';
      else w.word.spoiled = true;
      return;
    case 'no':
      if (pageInput(w, { type: 'answer', granted: false }) === true) w.word.said = 'no';
      else w.word.spoiled = true;
      return;
    case 'grantCdn':
    case 'grantOther':
      if (a === 'grantCdn') w.cdn = true;
      w.permissions += 1;
      if (w.open) w.toPage.push({ type: 'granted' });
      return;
    case 'revokeCdn':
    case 'revokeOther':
      if (a === 'revokeCdn') {
        w.cdn = false;
        w.word.spoiled = true;
      }
      w.permissions += 1;
      w.revokes += 1;
      portInput(w, { type: 'revoked' });
      return;
    case 'check0':
      return answer(w, 0);
    case 'check1':
      return answer(w, 1);
    case 'toHub':
      return toHub(w);
    case 'toPage':
      return toPage(w);
    case 'timeout':
      w.word.spoiled = true;
      if (w.startTimer !== null) pageInput(w, { type: 'startExpired', id: w.startTimer });
      return;
    case 'ttl':
      w.word.spoiled = true;
      if (w.askTimer !== null) pageInput(w, { type: 'askExpired', key: w.askTimer });
      return;
    case 'stop':
      pageInput(w, { type: 'stop' });
      w.word.said = 'stop';
      // The page disconnects its port when stopped.
      w.open = false;
      w.toHub = [];
      w.toPage = [];
      w.port = PORT_NET;
      return;
    case 'resume':
      pageInput(w, { type: 'resume' });
      w.word.said = null;
      w.word.spoiled = true;
      return;
    case 'drop':
      w.word.spoiled = true;
      return drop(w);
    case 'navigate':
      // Another document: the old one and its port go; the new page starts with nothing.
      w.open = false;
      w.toHub = [];
      w.toPage = [];
      w.port = PORT_NET;
      w.page = PAGE_NET;
      w.askTimer = null;
      w.startTimer = null;
      w.open = true;
      w.epoch += 1;
      w.word = { said: null, asked: false, spoiled: false };
      w.asks = 0;
      return;
  }
}

/** Everything on its way arrives, and Chrome answers every check, until nothing moves. */
function settle(w: World): void {
  for (let i = 0; i < 200; i += 1) {
    if (w.toHub.length) toHub(w);
    else if (w.toPage.length) toPage(w);
    else if (w.pending.length) answer(w, 0);
    else return;
  }
  throw new Error('never settled');
}

const fields = (x: object | null) => (x ? Object.keys(x).sort().join() : '');
const KEPT = [...KEPT_WATCH_FIELDS].sort().join();

function stepRules(w: World, path: string, broken: string[]): void {
  if (checking(w) > RESOURCES.check.limit) broken.push(`${checking(w)} checks at once after ${path}`);
  for (const [side, net] of [['page', w.page.net], ['background', w.port.net]] as const) if (net && fields(net) !== KEPT) broken.push(`${side} keeps ${fields(net)} after ${path}`);
  if (w.port.net && !w.committed.includes(w.port.net.id)) broken.push(`background runs ${w.port.net.id}, never committed, after ${path}`);
}

function settledRules(start: World, path: string, broken: string[]): void {
  const w = clone(start);
  settle(w);
  stepRules(w, `${path} (settled)`, broken);
  const page = w.page;
  const fail = (why: string) => broken.push(`${why} after ${path}: page ${page.phase} ${page.net?.id ?? '-'}, background ${w.port.net?.id ?? '-'}`);
  if ((page.net?.id ?? null) !== (w.port.net?.id ?? null)) fail('sides differ');
  if ((w.word.said === 'no' || w.word.said === 'stop') && (page.net || w.port.net)) fail(`watching after ${w.word.said}`);
  if (w.word.said === 'yes' && !w.word.spoiled && w.cdn && page.phase !== 'on') fail('not watching after yes');
  if (page.start || page.phase === 'starting') fail('page start left open');
  if (w.port.starts.length) fail('background start left open');
  if (w.port.revoking) fail('revoke check left running');
}

/** Every order of enabled events up to `depth` steps, a state seen with as many steps left tried once. */
function explore(cdn: boolean, depth: number): { states: number; broken: string[] } {
  const seen = new Map<string, number>();
  const broken: string[] = [];
  const walk = (w: World, path: Act[]) => {
    const left = depth - path.length;
    const key = JSON.stringify(w);
    if ((seen.get(key) ?? -1) >= left) return;
    seen.set(key, left);
    const at = path.join(' ') || '(start)';
    stepRules(w, at, broken);
    settledRules(w, at, broken);
    if (!left || broken.length > 5) return;
    for (const a of enabled(w)) {
      const next = clone(w);
      act(next, a);
      walk(next, [...path, a]);
    }
  };
  walk(START(cdn), []);
  return { states: seen.size, broken };
}

const DEPTH = Number(process.env.MACHINE_DEPTH ?? 10);

describe('the page and port state machines, in every order (38 to 40)', () => {
  for (const cdn of [false, true]) {
    it(`keep their rules in every order of up to ${DEPTH} events, sites ${cdn ? '' : 'not '}granted at first`, () => {
      const { states, broken } = explore(cdn, DEPTH);
      expect(broken.slice(0, 5)).toEqual([]);
      expect(states).toBeGreaterThan(10_000);
    }, 600_000);
  }
});
