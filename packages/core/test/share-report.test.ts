import { describe, expect, it } from 'vitest';
import { networkReading, playbackReading, Session, shareReport, type Inspection, type NetRequest, type RawEvent, type Verdict } from '../src';

const TOKEN = 'token=SECRET';
const start = (url: string): RawEvent => ({ type: 'session', t: 0, url, protocol: 'hls', engine: 'hls.js' }) as RawEvent;
const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({
  url,
  status: 200,
  mimeType: '',
  startedAt: 1_000_000,
  time: 100,
  timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 40, receive: 59 },
  bytes: 1000,
  ...over,
});
const verdict: Verdict = {
  state: 'bad',
  findings: [
    {
      id: 'failedRequests',
      level: 'bad',
      headline: { message: 'm', values: [{ count: 3 }] },
      suspects: ['cdn'],
      cleared: ['player'],
      evidence: [{ message: 'e', values: [], text: `https://cdn.example/a/seg-1.ts?${TOKEN}#frag` }],
      actions: ['tryA'],
    } as unknown as Verdict["findings"][number],
  ],
};

describe('a report to share', () => {
  it('carries no query or fragment in any address, and no score', () => {
    const r = shareReport({
      source: 'player',
      engine: 'hls.js',
      address: `https://cdn.example/master.m3u8?${TOKEN}`,
      readings: [playbackReading({ segmentCount: 4, stallCount: 1 } as never, 'vod', verdict, { startedAt: 5, spanMs: 10 })],
      inspection: null,
    });
    const text = JSON.stringify(r);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('#frag');
    expect(r.address).toBe('https://cdn.example/master.m3u8');
    expect([r.startedAt, r.elapsedMs]).toEqual([5, 10]);
    expect(r.readings[0]).toMatchObject({ kind: 'playback', goal: 'vod', state: 'bad', basis: { segments: 4, stalls: 1 } });
    expect(r.readings[0]!.findings[0]).toMatchObject({ suspects: ['cdn'], cleared: ['player'], actions: ['tryA'], evidence: [{ text: 'https://cdn.example/a/seg-1.ts' }] });
    expect(Object.keys(r).sort()).toEqual(['address', 'check', 'elapsedMs', 'engine', 'readings', 'source', 'startedAt', 'version']);
    expect(text).not.toMatch(/score/i);
  });

  it('counts the manifest check by severity, with the segments it read', () => {
    const inspection = { url: 'u', protocol: 'hls', checkedAt: 9, findings: [{ severity: 'error' }, { severity: 'warning' }, { severity: 'warning' }, { severity: 'info' }], variants: [], renditions: [], raw: [], segments: [{}, {}] } as unknown as Inspection;
    const r = shareReport({ source: 'devtools', engine: 'devtools', address: null, readings: [networkReading({ segmentCount: 2, requestCount: 5 } as never, 'general', verdict, null)], inspection });
    expect(r.check).toEqual({ checkedAt: 9, errors: 1, warnings: 2, info: 1, segments: 2 });
    expect(r.readings[0]!.basis).toEqual({ segments: 2, requests: 5 });
  });

  it('from a session: the readings asked for that have something to read, and how long they cover', () => {
    const s = new Session();
    expect(s.shareReport({ source: 'page', engine: 'page', choice: 'auto', playback: true, network: true }).readings).toEqual([]);
    s.addEvents([{ ...start(`https://cdn.example/l.m3u8?${TOKEN}`), wallStart: 77 } as RawEvent, { type: 'track', t: 4000, phase: 'list', kind: 'audio', count: 1 }]);
    s.addRequests([req(`https://cdn.example/l.m3u8?${TOKEN}`), req('https://cdn.example/1.ts', { startedAt: 1_002_000 })]);
    const both = s.shareReport({ source: 'page', engine: 'page', choice: 'auto', playback: true, network: true, address: 'https://site.example/watch' });
    expect(both.readings.map((r) => r.kind)).toEqual(['playback', 'network']);
    // From the earliest start to the latest end of the two readings, the gap between them included.
    expect([both.address, both.startedAt, both.elapsedMs]).toEqual(['https://site.example/watch', 77, 1_002_100 - 77]);
    expect(both.readings.map((r) => r.observed)).toEqual([{ startedAt: 77, spanMs: 4000 }, { startedAt: 1_000_000, spanMs: 2100 }]);
    const net = s.shareReport({ source: 'devtools', engine: 'devtools', choice: 'auto', playback: false, network: true, address: null });
    expect(net.readings.map((r) => r.kind)).toEqual(['network']);
    expect([net.startedAt, net.elapsedMs]).toEqual([1_000_000, 2100]);
    const player = s.shareReport({ source: 'player', engine: 'hls.js', choice: 'auto', playback: true, network: false });
    expect(player.address).toBe('https://cdn.example/l.m3u8');
    expect(JSON.stringify([both, net, player])).not.toContain('SECRET');
  });
});

describe('the window a report covers (41.2)', () => {
  it('comes from the data the session took in, so a report made later about an ended observation says the same', () => {
    const s = new Session();
    s.addEvents([{ ...start('https://cdn.example/l.m3u8'), wallStart: 1_000 } as RawEvent, { type: 'track', t: 7_800, phase: 'list', kind: 'audio', count: 1 }]);
    const one = s.shareReport({ source: 'page', engine: 'page', choice: 'auto', playback: true, network: false });
    // Time passes and nothing more comes in (the page closed): the same window, whatever the clock says.
    const two = s.shareReport({ source: 'page', engine: 'page', choice: 'auto', playback: true, network: false });
    expect([one.startedAt, one.elapsedMs, one.readings[0]!.basis]).toEqual([1_000, 7_800, { segments: 0, stalls: 0 }]);
    expect([two.startedAt, two.elapsedMs, two.readings[0]!.basis]).toEqual([one.startedAt, one.elapsedMs, one.readings[0]!.basis]);
    // The views carry the same window to whoever draws them.
    expect(s.playerView().observed).toEqual({ startedAt: 1_000, spanMs: 7_800 });
    s.addRequests([req('https://cdn.example/1.ts')]);
    expect(s.networkView().observed).toEqual({ startedAt: 1_000_000, spanMs: 100 });
    s.resetNetwork();
    expect(s.networkView().observed).toBeNull();
  });
});
