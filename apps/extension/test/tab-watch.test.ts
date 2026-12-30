import { describe, expect, it } from 'vitest';
import { ASK_TTL_MS, badgeOf, cardMode, FRESH, netStatus, parseRecord, step, viewOf, watchId, type Effect, type TabEvent, type TabRecord } from '../src/lib/tab-watch';
import type { PageReport } from '../src/lib/page-report';

const P = ['https://site.example/*', 'https://cdn.example/*'];
const NOW = 1_000_000;
const ctx = () => {
  let n = 0;
  return { now: NOW, newId: () => `id${(n += 1)}` };
};

/** Every kind of record a tab can be in. */
const STATES: Array<[string, TabRecord | null]> = [
  ['none kept', null],
  ['fresh', { watch: 'on', net: { s: 'none' } }],
  ['asking', { watch: 'on', net: { s: 'asking', patterns: P, at: NOW - 1000 } }],
  ['asking, stale', { watch: 'on', net: { s: 'asking', patterns: P, at: NOW - ASK_TTL_MS - 1 } }],
  ['denied', { watch: 'on', net: { s: 'denied' } }],
  ['watching', { watch: 'on', net: { s: 'on', id: 'old', patterns: P, since: NOW - 5000 }, doc: 'D1' }],
  ['stopped', { watch: 'off', net: { s: 'none' } }],
  // Not made by step, but a record read back may say so: it must never count as watched.
  ['stopped, net left on', { watch: 'off', net: { s: 'on', id: 'old', patterns: P, since: NOW - 5000 } }],
];

/** Every event, with its variants. */
const EVENTS: Array<[string, TabEvent]> = [
  ['ask', { e: 'ask', patterns: P }],
  ['ask, no sites', { e: 'ask', patterns: [] }],
  ['answer yes', { e: 'answer', granted: true }],
  ['answer no', { e: 'answer', granted: false }],
  ['granted', { e: 'granted', patterns: [...P].reverse() }],
  ['granted, other sites', { e: 'granted', patterns: [P[0]!] }],
  ['lost', { e: 'lost' }],
  ['stop', { e: 'stop' }],
  ['resume', { e: 'resume' }],
  ['report, new document', { e: 'report', doc: 'D2' }],
  ['report, no document', { e: 'report', doc: undefined }],
  ['load', { e: 'load' }],
  ['closed', { e: 'closed' }],
];

const ends = (effects: Effect[]) => effects.filter((x) => x.do === 'endNet').map((x) => (x as { id: string }).id);

describe('every event in every state', () => {
  for (const [sName, before] of STATES) {
    for (const [eName, ev] of EVENTS) {
      it(`${eName} when ${sName}`, () => {
        const { rec, effects } = step(before, ev, ctx());
        const was = watchId(before);
        const now = watchId(rec);
        // A watch that was on and isn't the same one any more is ended, with its id, so whatever carries it is dropped.
        if (was !== null && now !== was) expect(ends(effects)).toEqual([was]);
        else expect(ends(effects)).toEqual([]);
        // A stopped tab is never watched; a new watch only comes from Chrome confirming a fresh ask for the same sites.
        if (rec?.watch === 'off') expect(now).toBeNull();
        if (now !== null && now !== was) {
          expect(eName).toBe('granted');
          expect(sName).toBe('asking');
          expect(rec!.net).toMatchObject({ s: 'on', since: NOW });
        }
        // What is stored reads back as the same record.
        if (rec) expect(parseRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
        // Nothing changed: the same record, and nothing to do (but Chrome to ask, or a page that went).
        if (rec === before && !['load', 'closed'].includes(ev.e)) expect(effects.filter((x) => x.do !== 'confirm')).toEqual([]);
        // A yes from the popup is never taken as a grant: Chrome is asked.
        if (ev.e === 'answer' && ev.granted) expect(now).toBe(was);
        // A page that goes, or a stop, takes its reading and mark with it.
        if (['load', 'closed', 'stop'].includes(ev.e)) expect(effects.map((x) => x.do)).toEqual(expect.arrayContaining(['dropReport', 'badge']));
      });
    }
  }
});

describe('the transitions the person sees', () => {
  const next = (before: TabRecord | null, ...events: TabEvent[]) => {
    let rec = before;
    const c = ctx();
    for (const ev of events) rec = step(rec, ev, c).rec;
    return rec;
  };

  it('asks, waits for Chrome, then watches under a new id', () => {
    const rec = next(null, { e: 'ask', patterns: P }, { e: 'answer', granted: true });
    expect(netStatus(rec)).toBe('off');
    expect(step(rec, { e: 'answer', granted: true }, ctx()).effects).toEqual([{ do: 'confirm', patterns: P }]);
    const on = next(rec, { e: 'granted', patterns: P });
    expect([netStatus(on), watchId(on)]).toEqual(['on', 'id1']);
  });

  it('says Chrome refused, and offers the button again', () => {
    expect(netStatus(next(null, { e: 'ask', patterns: P }, { e: 'answer', granted: false }))).toBe('denied');
    expect(next(null, { e: 'ask', patterns: P }, { e: 'answer', granted: false }, { e: 'ask', patterns: P })?.net.s).toBe('asking');
  });

  it('never starts a watch the person stopped while Chrome was asking, nor from an ask that went stale', () => {
    expect(watchId(next(null, { e: 'ask', patterns: P }, { e: 'stop' }, { e: 'granted', patterns: P }))).toBeNull();
    expect(watchId(next(null, { e: 'ask', patterns: P }, { e: 'stop' }, { e: 'resume' }, { e: 'granted', patterns: P }))).toBeNull();
    expect(watchId(next(STATES[3]![1], { e: 'granted', patterns: P }))).toBeNull();
  });

  it('keeps a stop until the person resumes or the page loads another address', () => {
    const off = next(null, { e: 'stop' });
    expect(off?.watch).toBe('off');
    expect(next(off, { e: 'ask', patterns: P })?.net.s).toBe('none');
    expect(next(off, { e: 'report', doc: 'D' })).toBe(off);
    expect(next(off, { e: 'resume' })?.watch).toBe('on');
    expect(next(off, { e: 'load' })).toBeNull();
  });

  it('reads a damaged record as not watched', () => {
    expect(parseRecord({ watch: 'on', net: { s: 'on', patterns: P, since: 1 } }).net).toEqual({ s: 'none' });
    expect(parseRecord('x')).toEqual(FRESH);
    expect(parseRecord({ watch: 'off', net: { s: 'on', id: 'a', patterns: P, since: 1 } }).watch).toBe('off');
  });
});

describe('what the popup and the toolbar show', () => {
  const watching: TabRecord = { watch: 'on', net: { s: 'on', id: 'w2', patterns: P, since: 0 } };
  const net = (watch: string) => ({ watch, state: 'bad' as const, findings: [], figures: { requests: 4, failed: 4, medianTtfbMs: null, hitRatio: null, received: null } as never });
  const report = (watch: string): PageReport => ({ page: 'https://site.example/', video: true, state: 'ok', findings: [], figures: null, network: net(watch) });

  it("shows a network reading only under the tab's network watch now", () => {
    expect(viewOf(watching, report('w2'))?.network).toMatchObject({ watch: 'w2' });
    expect(badgeOf(watching, report('w2')).text).toBe('!');
    // A reading of an earlier watch (its end never reached the page, or it came late) is left out.
    expect(viewOf(watching, report('w1'))?.network).toBeNull();
    expect(badgeOf(watching, report('w1')).text).toBe('');
    // No network watch: no network reading, whatever the page sent.
    expect(viewOf(FRESH, report('w2'))?.network).toBeNull();
    expect(badgeOf(null, report('w2')).text).toBe('');
  });

  it('shows nothing of a stopped page', () => {
    expect(viewOf({ watch: 'off', net: { s: 'none' } }, report('w2'))).toBeNull();
    expect(badgeOf({ watch: 'off', net: { s: 'none' } }, { ...report('w2'), state: 'bad' }).text).toBe('');
  });
});

describe("the popup's watch card after a stop", () => {
  const watching: TabRecord = { watch: 'on', net: { s: 'on', id: 'w1', patterns: P, since: 0 } };
  const stopped: TabRecord = { watch: 'off', net: { s: 'none' } };

  it('shows a stop the background could not save as stopped, with its warning, whatever the record says', () => {
    // The old record was removed (the tab reads as fresh), or its removal failed too (it still says watching).
    expect(cardMode(null, 'unsaved')).toBe('stopUnsaved');
    expect(cardMode(watching, 'unsaved')).toBe('stopUnsaved');
    // Saved on a second try: the warning goes.
    expect(cardMode(stopped, 'kept')).toBe('stopped');
  });

  it('never shows a stop that did not reach the background as stopped', () => {
    expect(cardMode(watching, 'failed')).toBe('stopFailed');
    expect(cardMode(null, 'failed')).toBe('stopFailed');
    expect(cardMode(stopped, 'failed')).toBe('stopped');
  });

  it('follows the record when nothing was pressed', () => {
    expect([cardMode(watching, null), cardMode(stopped, null), cardMode(null, null)]).toEqual(['watching', 'stopped', 'watching']);
  });
});
