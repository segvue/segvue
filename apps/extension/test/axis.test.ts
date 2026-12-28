import { describe, expect, it } from 'vitest';
import { distinctLabels, logRange } from '../src/lib/axis';

describe('chart axes', () => {
  it('keeps a log axis to the data instead of whole decades', () => {
    const [lo, hi] = logRange(0.25, 148);
    expect(lo).toBeCloseTo(0.25 / 10 ** 0.2, 5);
    expect(hi).toBeCloseTo(148 * 10 ** 0.2, 3);
  });

  it('makes a flat log line at least a decade tall, centred on it', () => {
    const [lo, hi] = logRange(3, 3);
    expect(Math.log10(hi) - Math.log10(lo)).toBeCloseTo(1, 9);
    expect(Math.sqrt(lo * hi)).toBeCloseTo(3, 9);
    expect(logRange(null, null)).toEqual([1, 10]);
  });

  it('leaves repeated tick labels blank', () => {
    expect(distinctLabels(['0 ms', '0 ms', '1 ms', '1 ms', '', '2 ms'])).toEqual(['0 ms', '', '1 ms', '', '', '2 ms']);
  });

});
