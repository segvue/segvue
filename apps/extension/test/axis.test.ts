import { describe, expect, it } from 'vitest';
import { distinctLabels, logRange } from '../src/lib/axis';

describe('chart axes', () => {
  it('keeps a log axis to the data instead of whole decades', () => {
    // 0.25 to 148 Mb/s, a fifth of a decade either side, rounded out to 1, 2 or 5 of a decade.
    expect(logRange(0.25, 148)).toEqual([0.1, 500]);
  });

  it('makes a flat log line at least a decade tall, centred on it', () => {
    const [lo, hi] = logRange(34, 34);
    expect(lo).toBeLessThanOrEqual(34 / Math.sqrt(10));
    expect(hi).toBeGreaterThanOrEqual(34 * Math.sqrt(10));
    expect([lo, hi]).toEqual([10, 200]);
    expect(logRange(null, null)).toEqual([1, 10]);
  });

  it('leaves repeated tick labels blank', () => {
    expect(distinctLabels(['0 ms', '0 ms', '1 ms', '1 ms', '', '2 ms'])).toEqual(['0 ms', '', '1 ms', '', '', '2 ms']);
  });

});
