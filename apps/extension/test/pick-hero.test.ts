import { describe, expect, it } from 'vitest';
import { pickHero, type StatGroup } from '../src/components/Metric';

const groups: StatGroup[] = [
  { title: 'A', icon: 'clock', items: [{ stat: 'startup', label: 'Start', value: '1', tip: '' }, { stat: 'ttfb', label: 'TTFB', value: '1', tip: '' }] },
  { title: 'B', icon: 'gauge', items: [{ stat: 'buffer', label: 'Buffer', value: '0', tip: '' }, { stat: 'bitrateRatio', label: 'Ratio', value: '1', tip: '' }, { label: 'CDN', value: 'x', tip: '' }] },
];

describe('pickHero', () => {
  it('puts problems, then figures worth a look, before the goal\'s figures', () => {
    expect(pickHero(groups, { bitrateRatio: 'warn', buffer: 'bad' }, ['startup', 'ttfb'], 3)).toEqual(['buffer', 'bitrateRatio', 'startup']);
  });

  it('skips figures the summary does not have, and picks items without a stat key by label', () => {
    expect(pickHero(groups, {}, ['latency', 'CDN', 'startup'])).toEqual(['CDN', 'startup']);
  });
});
