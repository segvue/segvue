import { describe, expect, it } from 'vitest';
import { Aggregator, evaluatePlayback, type RawEvent } from '../src';

const session: RawEvent = { type: 'session', t: 0, url: 'https://site.example/watch', protocol: 'hls', engine: 'page' };
const sample = (t: number, position: number): RawEvent => ({ type: 'sample', t, position, bufferAhead: 10, playing: true, levelBitrate: null, bwEstimate: null });

describe('watching that begins mid-play', () => {
  it('counts as started with no start-up time', () => {
    const a = new Aggregator();
    a.push([session, { type: 'startup', t: 0, joined: true }, sample(500, 12.5)]);
    const s = a.summary();
    expect(s.startupState).toBe('started');
    expect(s.startupMs).toBeNull();
    expect(s.firstFrameMs).toBeNull();
    // No start-up figure to judge: neither a slow start nor a start-up note.
    const e = evaluatePlayback(s, 'general');
    expect(e.verdict.findings.map((f) => f.id)).not.toContain('slowStart');
    expect(e.assessment.notes.map((n) => n.key)).not.toContain('startup');
  });

  it('takes no later play or first frame for the start', () => {
    const a = new Aggregator();
    a.push([session, { type: 'startup', t: 0, joined: true }, { type: 'playRequest', t: 9000 }, { type: 'startup', t: 9400 }]);
    expect(a.summary().startupMs).toBeNull();
    // The later first frame isn't drawn as the start either.
    expect(a.view(null).waterfall?.find((st) => st.id === 'firstFrame')?.end ?? null).toBeNull();
  });

  it('still reads stalls, with nothing on the network to clear', () => {
    const a = new Aggregator();
    a.push([session, { type: 'startup', t: 0, joined: true }, sample(500, 1), { type: 'stallStart', t: 1000, position: 1 }, { type: 'stallEnd', t: 3500, position: 1 }, sample(4000, 1.5)]);
    const s = a.summary();
    expect(s.stallCount).toBe(1);
    expect(s.totalStallMs).toBe(2500);
    const e = evaluatePlayback(s, 'general');
    expect(e.verdict.findings[0]?.id).toBe('rebuffering');
    expect(e.verdict.findings[0]?.cleared).toEqual([]);
  });
});
