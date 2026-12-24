import type { ExportMeta } from '@segvue/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

const meta: ExportMeta = { app: 'SegVue', appVersion: 'test', engine: 'hls.js', startedAt: 0, exportedAt: 0, fullUrls: false };

/** A worker that only records what it is sent and crashes on demand. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  sent: unknown[] = [];
  terminated = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: unknown) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  crash() {
    this.onerror?.({ message: 'boom', preventDefault() {} });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWorker.all = [];
});

describe('CoreClient', () => {
  it('stops after repeated crashes and fails every later request at once', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { CoreClient } = await import('../src/player/core-client');
    const onRestart = vi.fn();
    const onStopped = vi.fn();
    const errors: unknown[][] = [];
    const client = new CoreClient({ onRestart, onStopped, onError: (...args) => errors.push(args) });
    for (let i = 0; i < 4; i++) FakeWorker.all[FakeWorker.all.length - 1]?.crash();
    expect(onRestart).toHaveBeenCalledTimes(3);
    expect(onStopped).toHaveBeenCalledTimes(1);
    const last = FakeWorker.all[FakeWorker.all.length - 1] as FakeWorker;
    expect(last.terminated).toBe(true);

    errors.length = 0;
    client.requestExport('json', meta, 'save');
    client.inspect('https://example.com/a.m3u8', 'hls');
    client.send([]);
    await Promise.resolve();
    expect(last.sent).toEqual([]);
    expect(errors.map(([during, , purpose]) => [during, purpose])).toEqual([
      ['export', 'save'],
      ['inspect', undefined],
    ]);
  });
});
