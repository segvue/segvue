import { describe, expect, it } from 'vitest';
import { visibleRange } from '../src/lib/virtual';

describe('visibleRange', () => {
  it('draws the rows in view plus a margin', () => {
    expect(visibleRange(0, 360, 36, 2000, 4)).toEqual({ start: 0, end: 14, padTop: 0, padBottom: 1986 * 36 });
  });

  it('follows the scroll position', () => {
    const r = visibleRange(36 * 100, 360, 36, 2000, 4);
    expect(r.start).toBe(96);
    expect(r.end).toBe(114);
    expect(r.padTop + (r.end - r.start) * 36 + r.padBottom).toBe(2000 * 36);
  });

  it('stays inside the list near the end', () => {
    const r = visibleRange(36 * 1995, 360, 36, 2000, 4);
    expect(r.end).toBe(2000);
    expect(r.padBottom).toBe(0);
  });

  it('handles an empty list', () => {
    expect(visibleRange(0, 360, 36, 0)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 });
  });
});
