import type { NetRequest } from '@segvue/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureQueue } from '../src/devtools/capture-queue';

const req = (url: string) => ({ url }) as NetRequest;

describe('CaptureQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends rows in one batch', () => {
    const sent: string[][] = [];
    const q = new CaptureQueue((rows) => sent.push(rows.map((r) => r.url)), 300);
    q.add([req('a')], q.round);
    q.add([req('b')], q.round);
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([['a', 'b']]);
  });

  it('drops a waiting batch on Clear, so cleared requests do not come back', () => {
    const sent: string[][] = [];
    const q = new CaptureQueue((rows) => sent.push(rows.map((r) => r.url)), 300);
    q.add([req('old')], q.round);
    q.reset();
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([]);
    q.add([req('new')], q.round);
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([['new']]);
  });

  it('drops rows whose read started before a page change', () => {
    const sent: string[][] = [];
    const q = new CaptureQueue((rows) => sent.push(rows.map((r) => r.url)), 300);
    const before = q.round;
    q.reset(); // the page navigated while a body was still being read
    q.add([req('late')], before);
    q.sendNow([req('history')], before);
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([]);
  });

  it('sends nothing after close', () => {
    const send = vi.fn();
    const q = new CaptureQueue(send, 300);
    const round = q.round;
    q.add([req('a')], round);
    q.close();
    q.add([req('b')], q.round);
    q.sendNow([req('c')], q.round);
    vi.advanceTimersByTime(1000);
    expect(send).not.toHaveBeenCalled();
  });
});
