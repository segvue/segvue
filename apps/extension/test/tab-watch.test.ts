import { describe, expect, it } from 'vitest';
import { badgeOf, cardMode, viewOf } from '../src/lib/tab-watch';
import { isNetWatch, isPageStatus } from '../src/lib/net-watch';
import type { PageReport } from '../src/lib/page-report';

const P = ['https://site.example/*'];
const net = (watch: string) => ({ watch, state: 'bad' as const, findings: [], figures: { requests: 4, failed: 4, medianTtfbMs: null, hitRatio: null, received: null } as never });
const report = (watch: string): PageReport => ({ page: 'https://site.example/', video: true, state: 'ok', findings: [], figures: null, network: net(watch) });

describe('what the popup and the toolbar show', () => {
  it("shows a network reading only under the network watch running now", () => {
    expect(viewOf('w2', report('w2'))?.network).toMatchObject({ watch: 'w2' });
    expect(badgeOf('w2', report('w2')).text).toBe('!');
    expect(viewOf('w2', report('w1'))?.network).toBeNull();
    expect(badgeOf('w3', report('w2')).text).toBe('');
    expect(viewOf(null, report('w2'))?.network).toBeNull();
    expect(badgeOf(null, report('w2')).text).toBe('');
    expect(viewOf(null, null)).toBeNull();
  });

  it("shows the page's own word on a stop: stopped when it said so, and a stop it never confirmed as no stop", () => {
    expect(cardMode(true, null)).toBe('stopped');
    expect(cardMode(true, 'failed')).toBe('stopped');
    expect(cardMode(false, 'kept')).toBe('watching');
    expect(cardMode(false, 'failed')).toBe('stopFailed');
    expect(cardMode(false, null)).toBe('watching');
  });

  it("takes only a well-formed answer from the page's watch", () => {
    expect(isPageStatus({ stopped: false, phase: 'none', net: null, endedAt: null, report: null })).toBe(true);
    expect(isPageStatus({ stopped: false, phase: 'on', net: { id: 'w1', patterns: P, since: 1 }, endedAt: null, report: null })).toBe(true);
    expect(isPageStatus({ stopped: false, phase: 'on', net: { id: 'w1', patterns: [], since: 1 }, endedAt: null, report: null })).toBe(false);
    expect(isPageStatus({ stopped: 'no', phase: 'none', net: null, endedAt: null, report: null })).toBe(false);
    expect(isPageStatus(true)).toBe(false);
    expect(isNetWatch({ id: 'w', patterns: P, since: 0 })).toBe(true);
    expect(isNetWatch({ id: 'w', patterns: [1], since: 0 })).toBe(false);
  });
});
