import { describe, expect, it } from 'vitest';
import { Aggregator, buildExport, compareSessions, isSavedSession, SAVED_MAX_POINTS, savedFromExport, sessionIssues, type SavedSession } from '../src';

const meta = { app: 'SegVue', appVersion: '0.1.0', engine: 'hls.js 1', startedAt: Date.UTC(2026, 11, 23), exportedAt: Date.UTC(2026, 11, 23, 0, 5) };

function exported(stalls: number, samples = 10): string {
  const agg = new Aggregator();
  agg.push([{ type: 'session', t: 0, url: 'https://cdn.example/live/master.m3u8', protocol: 'hls', engine: 'hls.js 1', startedAt: 0 }] as never);
  // A session that started and loaded a segment, so the player's verdict judges it.
  agg.push([
    { type: 'playRequest', t: 0 },
    { type: 'startup', t: 500 },
    { type: 'segment', t: 900, kind: 'main', level: 0, duration: 4, bytes: 1_000_000, tRequest: 600, tFirstByte: 650, tEnd: 900, bwEstimate: 5_000_000, start: 0, sn: 1 },
  ] as never);
  for (let i = 0; i < samples; i += 1) {
    agg.push([{ type: 'sample', t: i * 1000, position: i, bufferAhead: 10, playing: true, levelBitrate: 2_000_000, bwEstimate: 5_000_000, live: false }] as never);
  }
  for (let i = 0; i < stalls; i += 1) {
    agg.push([
      { type: 'stallStart', t: 20_000 + i * 5000, position: 20 + i },
      { type: 'stallEnd', t: 21_000 + i * 5000, position: 20 + i },
    ] as never);
  }
  return buildExport('json', agg.snapshot(), meta, { url: 'x', protocol: 'hls', checkedAt: 0, findings: [{ code: 'hlsMissingCodecs', severity: 'warning' }], variants: [], renditions: [], raw: [] } as never).text;
}

describe('saved sessions', () => {
  it('reads a session export and thins its samples', () => {
    const saved = savedFromExport(exported(0, 1000), { id: 'a', savedAt: 5, source: 'saved' });
    expect(saved).not.toBeNull();
    expect(isSavedSession(saved)).toBe(true);
    expect(saved).toMatchObject({ id: 'a', url: 'https://cdn.example/live/master.m3u8', protocol: 'hls', engine: 'hls.js 1', startedAt: meta.startedAt, durationMs: 999_000 });
    expect(saved?.findings).toEqual({ error: 0, warning: 1, info: 0 });
    expect(saved!.samples.t.length).toBeLessThanOrEqual(SAVED_MAX_POINTS + 1);
    expect(saved!.samples.t.at(-1)).toBe(999);
  });

  it('turns away files that are not session exports', () => {
    expect(savedFromExport('not json', { id: 'x', savedAt: 0, source: 'imported' })).toBeNull();
    expect(savedFromExport('{"format":"other","summary":{}}', { id: 'x', savedAt: 0, source: 'imported' })).toBeNull();
    expect(isSavedSession({ id: 'x' })).toBe(false);
  });

  it('marks the best and worst value of each figure', () => {
    const a = savedFromExport(exported(0), { id: 'a', savedAt: 1, source: 'saved' }) as SavedSession;
    const b = savedFromExport(exported(3), { id: 'b', savedAt: 2, source: 'imported' }) as SavedSession;
    const rows = compareSessions([a, b]);
    const stalls = rows.find((r) => r.key === 'stalls');
    expect(stalls).toMatchObject({ values: [0, 3], best: 0, worst: 1, better: 'lower' });
    const stallTime = rows.find((r) => r.key === 'stallTime');
    expect(stallTime?.values).toEqual([0, 3000]);
    // Equal values, or a figure with no better side, mark nothing.
    expect(rows.find((r) => r.key === 'switches')).toMatchObject({ best: null, worst: null });
    // Figures that no session has, like DRM license time, are left out.
    expect(rows.some((r) => r.key === 'license')).toBe(false);
    expect(sessionIssues(b).bad + sessionIssues(b).warn).toBeGreaterThan(0);
    expect(sessionIssues(a)).toEqual({ warn: 0, bad: 0 });
  });
});

describe('compare counts what the verdict found', () => {
  it('counts a finding the figure levels leave out, and follows the chosen goal', async () => {
    const { syntheticCases } = await import('./captures/synthetic');
    const { Aggregator: Agg } = await import('../src');
    const c = syntheticCases()['player-short-stalls-2x100-with-drops'];
    if (!c || c.source !== 'player') throw new Error('missing case');
    const agg = new Agg();
    agg.push(c.events);
    const saved = { summary: agg.summary() } as unknown as SavedSession;
    // Three quality drops: the player says "worth a look"; the compare list said nothing before 1.2.0's fix.
    expect(sessionIssues(saved)).toEqual({ warn: 1, bad: 0 });
    expect(sessionIssues(saved, 'vod').warn).toBeGreaterThan(0);
  });
});
