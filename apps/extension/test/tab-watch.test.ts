import { describe, expect, it } from 'vitest';
import { ASK_TTL_MS, badgeOf, cardMode, FRESH, isPageStatus, netStatus, step, viewOf, watchId, type Effect, type TabEvent, type TabState } from '../src/lib/tab-watch';
import type { PageReport } from '../src/lib/page-report';

const P = ['https://site.example/*', 'https://cdn.example/*'];
const NOW = 1_000_000;
const ctx = () => {
  let n = 0;
  return { now: NOW, newId: () => `id${(n += 1)}` };
};
const W = { id: 'old', patterns: P, since: NOW - 5000 };

/** Every state the background's copy of a tab can be in. */
const STATES: Array<[string, TabState | null]> = [
  ['none kept', null],
  ['fresh', { net: { s: 'none' } }],
  ['asking', { net: { s: 'asking', patterns: P, at: NOW - 1000 } }],
  ['asking, stale', { net: { s: 'asking', patterns: P, at: NOW - ASK_TTL_MS - 1 } }],
  ['denied', { net: { s: 'denied' } }],
  ['starting', { net: { s: 'starting', ...W }, doc: 'D1' }],
  ['watching', { net: { s: 'on', ...W }, doc: 'D1' }],
];

/** Every event, with its variants. */
const EVENTS: Array<[string, TabEvent]> = [
  ['ask', { e: 'ask', patterns: P }],
  ['ask, no sites', { e: 'ask', patterns: [] }],
  ['answer yes', { e: 'answer', granted: true }],
  ['answer no', { e: 'answer', granted: false }],
  ['granted', { e: 'granted', patterns: [...P].reverse() }],
  ['granted, other sites', { e: 'granted', patterns: [P[0]!] }],
  ['taken', { e: 'taken', id: 'old', ok: true }],
  ['not taken', { e: 'taken', id: 'old', ok: false }],
  ['taken, other id', { e: 'taken', id: 'other', ok: true }],
  ['adopt', { e: 'adopt', watch: { id: 'kept', patterns: P, since: NOW - 9000 } }],
  ['lost', { e: 'lost' }],
  ['stop', { e: 'stop' }],
  ['report, new document', { e: 'report', doc: 'D2' }],
  ['report, no document', { e: 'report', doc: undefined }],
  ['load', { e: 'load' }],
  ['closed', { e: 'closed' }],
];

const ends = (effects: Effect[]) => effects.filter((x) => x.do === 'endNet').map((x) => (x as { id: string }).id);
/** The id the page may hold: a watch it is being handed counts, so its end is told too. */
const held = (s: TabState | null) => (s && (s.net.s === 'on' || s.net.s === 'starting') ? s.net.id : null);

describe('every event in every state', () => {
  for (const [sName, before] of STATES) {
    for (const [eName, ev] of EVENTS) {
      it(`${eName} when ${sName}`, () => {
        const { state, effects } = step(before, ev, ctx());
        const was = held(before);
        const now = held(state);
        // A watch the page may hold that isn't the same one any more is ended, with its id, so whatever carries it is dropped.
        if (was !== null && now !== was) expect(ends(effects)).toEqual(ev.e === 'taken' && !ev.ok ? [] : [was]);
        else expect(ends(effects)).toEqual([]);
        // A new watch comes only from Chrome confirming a fresh ask for the same sites, handed to the page first.
        if (now !== null && now !== was && ev.e !== 'adopt') {
          expect([eName, sName]).toEqual(['granted', 'asking']);
          expect(state!.net).toMatchObject({ s: 'starting', since: NOW });
          expect(effects.map((x) => x.do)).toEqual(['startNet']);
        }
        // Requests are passed on only once the page took the watch.
        if (watchId(state) !== null && watchId(state) !== watchId(before)) expect(['taken', 'adopt']).toContain(ev.e);
        // Nothing changed: the same state, and nothing to do (but Chrome to ask, or a page that went).
        if (state === before && !['load', 'closed'].includes(ev.e)) expect(effects.filter((x) => x.do !== 'confirm')).toEqual([]);
        // A yes from the popup is never taken as a grant: Chrome is asked.
        if (ev.e === 'answer' && ev.granted) expect(now).toBe(was);
        // A stop ends the network watch here at once, whatever the page answers.
        if (ev.e === 'stop') expect(watchId(state)).toBeNull();
        // A page that goes takes its reading and mark with it.
        if (['load', 'closed'].includes(ev.e)) expect(effects.map((x) => x.do)).toEqual(expect.arrayContaining(['dropReport', 'badge']));
      });
    }
  }
});

describe('the transitions the person sees', () => {
  const next = (before: TabState | null, ...events: TabEvent[]) => {
    const c = ctx();
    let s = before;
    for (const ev of events) s = step(s, ev, c).state;
    return s;
  };

  it('asks, waits for Chrome, hands the page the watch, and watches once it took it', () => {
    const s = next(null, { e: 'ask', patterns: P }, { e: 'granted', patterns: P });
    expect(s?.net).toMatchObject({ s: 'starting', id: 'id1' });
    expect(watchId(s)).toBeNull();
    expect(watchId(next(s, { e: 'taken', id: 'id1', ok: true }))).toBe('id1');
    // The page didn't take it (stopped, or gone): no watch, and the button again.
    expect(next(s, { e: 'taken', id: 'id1', ok: false })?.net.s).toBe('none');
  });

  it('says Chrome refused, and offers the button again', () => {
    const s = next(null, { e: 'ask', patterns: P }, { e: 'answer', granted: false });
    expect(netStatus(s)).toBe('denied');
    expect(next(s, { e: 'ask', patterns: P })?.net.s).toBe('asking');
  });

  it('never starts a watch from an ask that went stale, or for other sites', () => {
    expect(next({ net: { s: 'asking', patterns: P, at: NOW - ASK_TTL_MS - 1 } }, { e: 'granted', patterns: P })?.net.s).toBe('asking');
    expect(next({ net: { s: 'asking', patterns: P, at: NOW } }, { e: 'granted', patterns: [P[0]!] })?.net.s).toBe('asking');
  });

  it("goes on with the page's own watch as the worker starts again, and only when none runs here", () => {
    expect(watchId(next(null, { e: 'adopt', watch: W }))).toBe('old');
    expect(watchId(next({ net: { s: 'on', id: 'mine', patterns: P, since: 0 } }, { e: 'adopt', watch: W }))).toBe('mine');
  });
});

describe('what the popup and the toolbar show', () => {
  const watching: TabState = { net: { s: 'on', id: 'w2', patterns: P, since: 0 } };
  const net = (watch: string) => ({ watch, state: 'bad' as const, findings: [], figures: { requests: 4, failed: 4, medianTtfbMs: null, hitRatio: null, received: null } as never });
  const report = (watch: string): PageReport => ({ page: 'https://site.example/', video: true, state: 'ok', findings: [], figures: null, network: net(watch) });

  it("shows a network reading only under the tab's network watch now", () => {
    expect(viewOf('w2', report('w2'))?.network).toMatchObject({ watch: 'w2' });
    expect(badgeOf(watching, report('w2')).text).toBe('!');
    // A reading of an earlier watch (its end never reached the page, or it came late) is left out.
    expect(viewOf('w2', report('w1'))?.network).toBeNull();
    expect(badgeOf({ net: { s: 'on', id: 'w3', patterns: P, since: 0 } }, report('w2')).text).toBe('');
    // No network watch, or one still being handed to the page: no network reading, whatever the page sent.
    expect(viewOf(null, report('w2'))?.network).toBeNull();
    expect(badgeOf(FRESH, report('w2')).text).toBe('');
    expect(badgeOf({ net: { s: 'starting', id: 'w2', patterns: P, since: 0 } }, report('w2')).text).toBe('');
  });
});

describe("the popup's watch card", () => {
  it("shows the page's own word: stopped when it said so, and a stop it never confirmed as no stop", () => {
    expect(cardMode(true, null)).toBe('stopped');
    expect(cardMode(true, 'failed')).toBe('stopped');
    expect(cardMode(false, 'kept')).toBe('watching');
    expect(cardMode(false, 'failed')).toBe('stopFailed');
    expect(cardMode(false, null)).toBe('watching');
  });

  it("takes only a well-formed answer from the page's watch", () => {
    expect(isPageStatus({ stopped: false, net: null, report: null })).toBe(true);
    expect(isPageStatus({ stopped: false, net: { id: 'w1', patterns: P, since: 1 }, report: null })).toBe(true);
    expect(isPageStatus({ stopped: false, net: { id: 'w1', patterns: [], since: 1 }, report: null })).toBe(false);
    expect(isPageStatus({ stopped: 'no', net: null, report: null })).toBe(false);
    expect(isPageStatus(true)).toBe(false);
  });
});
