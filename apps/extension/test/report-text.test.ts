import { describe, expect, it, vi } from 'vitest';
import { shareReport, type ReportReading } from '@segvue/core';

// Message keys with their arguments, so the test reads what the report says without a language loaded.
vi.mock('../src/lib/i18n', () => ({
  t: (key: string, args?: string | string[]) => [key, ...(args === undefined ? [] : Array.isArray(args) ? args : [args])].join('|'),
  uiLocale: () => 'en',
}));
vi.mock('../src/lib/format', async (load) => ({ ...(await load<object>()), formatDuration: (ms: number) => `${ms}ms` }));

const { reportText } = await import('../src/components/Verdict');

const reading = (kind: ReportReading['kind'], observed: ReportReading['observed']): ReportReading => ({ kind, goal: 'general', state: 'ok', basis: { segments: 1, requests: 1, stalls: 0 }, observed, findings: [] });
const iso = (ms: number) => new Date(ms).toISOString();

describe('the report text says each reading’s own window (42.3)', () => {
  it('two readings: each its own line, then the elapsed time from the first start to the last end', () => {
    const r = shareReport({ source: 'page', engine: 'page', address: null, readings: [reading('playback', { startedAt: 1_000, spanMs: 4_000 }), reading('network', { startedAt: 4_000, spanMs: 3_000 })], inspection: null });
    const lines = reportText(r).split('\n');
    expect(lines).toContain(`rpElapsed|${iso(1_000)}|6000ms`);
    const playback = lines.indexOf(lines.find((l) => l.startsWith('## rpPlayback'))!);
    const network = lines.indexOf(lines.find((l) => l.startsWith('## rpNetwork'))!);
    expect(lines[playback + 1]).toBe(`rpSpan|${iso(1_000)}|4000ms`);
    expect(lines[network + 1]).toBe(`rpSpan|${iso(4_000)}|3000ms`);
  });

  it('one reading: its own line only, and a reading with no start says how long only', () => {
    const one = reportText(shareReport({ source: 'player', engine: 'hls.js', address: null, readings: [reading('playback', { startedAt: null, spanMs: 9_000 })], inspection: null }));
    expect(one).toContain('rpSpanOnly|9000ms');
    expect(one).not.toContain('rpElapsed');
    const mixed = reportText(shareReport({ source: 'page', engine: 'page', address: null, readings: [reading('playback', { startedAt: null, spanMs: 9_000 }), reading('network', { startedAt: 4_000, spanMs: 3_000 })], inspection: null }));
    // Only one reading can be placed in time, so there is no elapsed line to give.
    expect(mixed).not.toContain('rpElapsed');
    expect(mixed).toContain('rpSpanOnly|9000ms');
    expect(mixed).toContain(`rpSpan|${iso(4_000)}|3000ms`);
  });
});
