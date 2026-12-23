import { describe, expect, it } from 'vitest';
import { lastFinite, positiveOrNull } from '../src/lib/series';

describe('lastFinite', () => {
  it('returns the last finite value, skipping gaps', () => {
    expect(lastFinite([1, 2, null, undefined])).toBe(2);
    expect(lastFinite([1, Number.NaN])).toBe(1);
    expect(lastFinite([])).toBeNull();
    expect(lastFinite(undefined)).toBeNull();
  });
});

describe('positiveOrNull', () => {
  it('keeps only values a log scale can draw', () => {
    expect(positiveOrNull(1.5)).toBe(1.5);
    expect(positiveOrNull(0)).toBeNull();
    expect(positiveOrNull(null)).toBeNull();
  });
});
