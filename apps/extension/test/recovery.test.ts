import { describe, expect, it } from 'vitest';
import { RetryBudget } from '../src/player/recovery';

describe('RetryBudget', () => {
  it('allows max attempts within the window and gives them back later', () => {
    let now = 0;
    const budget = new RetryBudget(2, 1000, () => now);
    expect(budget.take()).toBe(true);
    now = 100;
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
    now = 1050;
    expect(budget.take()).toBe(true);
    expect(budget.used).toBe(2);
  });
});

import { isFatalDashError } from '../src/player/dash-errors';

describe('isFatalDashError', () => {
  it('stops for manifest and capability errors, and for anything before the stream starts', () => {
    expect(isFatalDashError(25, true)).toBe(true);
    expect(isFatalDashError(35, true)).toBe(true);
    expect(isFatalDashError(112, true)).toBe(true);
    expect(isFatalDashError(27, false)).toBe(true);
  });

  it('keeps playing through errors dash.js recovers from', () => {
    expect(isFatalDashError(27, true)).toBe(false);
    expect(isFatalDashError(16, true)).toBe(false);
    expect(isFatalDashError('unknown', true)).toBe(false);
  });
});
