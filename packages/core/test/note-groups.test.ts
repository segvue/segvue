import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Aggregator, NetworkModel, evaluateNetwork, evaluatePlayback, groupNotes, parseCapture, resolveGoal, resolveNetworkGoal, type Capture, type Evaluation } from '../src';
import { syntheticCases } from './captures/synthetic';

function evaluationOf(c: Capture): Evaluation {
  if (c.source === 'player') {
    const agg = new Aggregator();
    agg.push(c.events);
    const s = agg.summary();
    return evaluatePlayback(s, resolveGoal(c.goal, s.live));
  }
  const m = new NetworkModel();
  m.push(c.requests);
  const { summary, requests } = m.snapshot();
  return evaluateNetwork(summary, resolveNetworkGoal(c.goal, summary.streamLive), requests);
}

const captures: [string, Capture][] = [
  ...Object.entries(syntheticCases()),
  ...readdirSync('test/captures/real').map((f) => [f, parseCapture(readFileSync(`test/captures/real/${f}`, 'utf8'))] as [string, Capture]),
];

describe('notes grouped under their finding', () => {
  for (const [name, c] of captures) {
    it(`${name}: every note once, every warning under a finding`, () => {
      const e = evaluationOf(c);
      const groups = groupNotes(e);
      const flat = groups.flatMap((g) => g.notes);
      expect(flat).toHaveLength(e.assessment.notes.length);
      expect(new Set(flat)).toEqual(new Set(e.assessment.notes));
      // A finding group holds only notes its finding covers.
      for (const g of groups) {
        if (!g.finding) continue;
        const i = e.verdict.findings.indexOf(g.finding);
        for (const n of g.notes) expect(e.covers[i]).toContain(n.key);
      }
      // Once the verdict judged, no warning is left outside a finding.
      if (e.verdict.state !== 'waiting') for (const n of groups.find((g) => !g.finding)?.notes ?? []) expect(n.level).toBe('info');
    });
  }

  it('groups follow the verdict order and leave empty findings out', () => {
    const groups = groupNotes({
      assessment: { notes: [{ level: 'warn', key: 'stalls', message: 'a', values: [] }, { level: 'info', key: 'switches', message: 'b', values: [] }], levels: {} } as never,
      verdict: { state: 'warn', findings: [{ id: 'x' }, { id: 'y' }] } as never,
      covers: [[], ['stalls']],
    });
    expect(groups.map((g) => g.finding?.id ?? null)).toEqual(['y', null]);
  });
});
