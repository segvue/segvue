import { describe, expect, it } from 'vitest';
import { fitColumns, TABLE_MIN_WIDTH, URL_MIN_WIDTH } from '../src/lib/table-columns';

describe('fitColumns', () => {
  it('shows every column on a wide panel', () => {
    expect([...fitColumns(1200)].sort()).toEqual(['download', 'phase', 'rate', 'ratio']);
  });

  it('drops the phase bar first and the download time last', () => {
    expect(fitColumns(800).has('phase')).toBe(false);
    expect(fitColumns(800).has('download')).toBe(true);
    expect(fitColumns(400).size).toBe(0);
  });

  it('always leaves the URL its minimum when the optional columns are enough to give', () => {
    const widths = { download: 70, rate: 78, ratio: 62, phase: 84 } as const;
    for (let width = 562; width <= 1400; width += 7) {
      const used = 342 + [...fitColumns(width)].reduce((sum, key) => sum + widths[key], 0);
      expect(width - used).toBeGreaterThanOrEqual(URL_MIN_WIDTH);
    }
  });

  it('keeps the URL its room on a panel narrower than every fixed column', () => {
    // At 360px nothing optional fits; the table's minimum width leaves the URL its room and scrolls sideways.
    expect(fitColumns(360).size).toBe(0);
    expect(TABLE_MIN_WIDTH - 342).toBe(URL_MIN_WIDTH);
  });
});
