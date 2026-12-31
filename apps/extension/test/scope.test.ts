import { describe, expect, it } from 'vitest';
import { Scope } from '../src/lib/scope';

describe('a scope owns the work started for one thing', () => {
  it("counts a job against its owners' limits until it returns, and refuses one beyond", async () => {
    const port = new Scope(null, { check: 2 });
    const a = new Scope(port);
    const b = new Scope(port);
    const hang = new Promise<boolean>(() => undefined);
    const done = Promise.withResolvers<boolean>();
    expect(a.run('check', () => hang)).not.toBeNull();
    const second = b.run('check', () => done.promise);
    expect(second).not.toBeNull();
    expect(b.run('check', () => Promise.resolve(true))).toBeNull();
    expect([port.running('check'), a.running('check'), b.running('check')]).toEqual([2, 1, 1]);
    done.resolve(true);
    await second;
    expect(port.running('check')).toBe(1);
    // A job that hangs still counts after its owner ended.
    a.end();
    expect(port.running('check')).toBe(1);
  });

  it('starts nothing for an owner that ended, and ends those it owns first', () => {
    const order: string[] = [];
    const port = new Scope();
    const child = new Scope(port);
    child.onEnd(() => order.push('child'));
    port.onEnd(() => order.push('port'));
    port.end();
    expect(order).toEqual(['child', 'port']);
    expect([child.ended, child.signal.aborted]).toEqual([true, true]);
    expect(child.run('check', () => Promise.resolve(1))).toBeNull();
    // Something registered after the end is dropped at once; ending again does nothing.
    child.onEnd(() => order.push('late'));
    port.end();
    expect(order).toEqual(['child', 'port', 'late']);
  });
});
