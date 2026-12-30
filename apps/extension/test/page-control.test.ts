import { describe, expect, it } from 'vitest';
import { PageControl, type Watching } from '../src/lib/page-control';
import { NET_ENDED, NET_START, RESUME_WATCH, STOP_WATCH, WATCH_STATUS } from '../src/lib/net-watch';
import { NET_REQUEST } from '../src/lib/page-report';

const P = ['https://cdn.example/*'];

function setup() {
  const log: string[] = [];
  let begun = 0;
  const control = new PageControl((): Watching => {
    begun += 1;
    return {
      startNetwork: (id) => void log.push(`start ${id}`),
      endNetwork: (id) => void log.push(`end ${id}`),
      addRequest: (r, w) => void log.push(`req ${r.url} ${w}`),
      current: () => null,
      report: () => void log.push('report'),
      stop: () => void log.push('stop'),
    };
  });
  return { control, log, begun: () => begun };
}

const req = (watch: string) => ({ type: NET_REQUEST, watch, request: { url: 'u' } });

describe("the page's watch", () => {
  it('takes a network watch and reads only its requests', () => {
    const { control, log } = setup();
    expect(control.handle(req('w1'))).toBeNull();
    expect(control.handle({ type: NET_START, watch: { id: 'w1', patterns: P, since: 5 } })).toEqual({ answer: true });
    control.handle(req('w1'));
    control.handle(req('w0'));
    expect(log).toEqual(['start w1', 'req u w1']);
    expect(control.handle({ type: WATCH_STATUS })?.answer).toEqual({ stopped: false, net: { id: 'w1', patterns: P, since: 5 }, report: null });
  });

  it('refuses a malformed network watch', () => {
    const { control } = setup();
    expect(control.handle({ type: NET_START, watch: { id: 'w1', patterns: [], since: 5 } })).toEqual({ answer: false });
    expect(control.handle({ type: NET_START })).toEqual({ answer: false });
  });

  it('ends only the network watch it holds', () => {
    const { control, log } = setup();
    control.handle({ type: NET_START, watch: { id: 'w2', patterns: P, since: 5 } });
    control.handle({ type: NET_ENDED, watch: 'w1' });
    expect(control.status().net?.id).toBe('w2');
    expect(control.handle({ type: NET_ENDED, watch: 'w2' })).toEqual({ answer: true });
    expect(control.status().net).toBeNull();
    expect(log).toContain('end w2');
  });

  it('keeps a stop: takes no network watch and reads nothing until resumed', () => {
    const { control, log, begun } = setup();
    control.handle({ type: NET_START, watch: { id: 'w1', patterns: P, since: 5 } });
    expect(control.handle({ type: STOP_WATCH })).toEqual({ answer: true });
    expect(control.status()).toEqual({ stopped: true, net: null, report: null });
    expect(control.handle({ type: NET_START, watch: { id: 'w2', patterns: P, since: 6 } })).toEqual({ answer: false });
    control.handle(req('w1'));
    control.again();
    expect(log).toEqual(['start w1', 'stop']);
    // A second stop is the same stop.
    expect(control.handle({ type: STOP_WATCH })).toEqual({ answer: true });
    expect(control.handle({ type: RESUME_WATCH })).toEqual({ answer: true });
    expect([control.status().stopped, begun()]).toEqual([false, 2]);
    // A resume of a running watch starts no second one.
    control.handle({ type: RESUME_WATCH });
    expect(begun()).toBe(2);
  });

  it("answers nothing it doesn't know", () => {
    expect(setup().control.handle({ type: 'segvue:other' })).toBeNull();
    expect(setup().control.handle(null)).toBeNull();
  });
});
