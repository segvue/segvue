import { describe, expect, it } from 'vitest';
import { shallowEqual } from '../src/lib/memo';

describe('shallowEqual', () => {
  it('compares props by identity, key by key', () => {
    const list = [1];
    expect(shallowEqual({ a: list, b: 'x' }, { a: list, b: 'x' })).toBe(true);
    expect(shallowEqual({ a: [1] }, { a: [1] })).toBe(false);
    expect(shallowEqual({ a: 1 } as Record<string, number>, { a: 1, b: 2 })).toBe(false);
  });
});
