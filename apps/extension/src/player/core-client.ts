import type { FromWorker, RawEvent, Snapshot, ToWorker } from '@segvue/core';

/** UI-thread handle to the core worker. */
export class CoreClient {
  private readonly worker: Worker;

  constructor(onSnapshot: (snapshot: Snapshot) => void) {
    this.worker = new Worker(new URL('../worker/core.worker.ts', import.meta.url), {
      type: 'module',
      name: 'segvue-core',
    });
    this.worker.onmessage = (event: MessageEvent<FromWorker>) => {
      if (event.data.type === 'snapshot') onSnapshot(event.data.snapshot);
    };
  }

  send(events: RawEvent[]): void {
    this.post({ type: 'events', events });
  }

  reset(): void {
    this.post({ type: 'reset' });
  }

  terminate(): void {
    this.worker.terminate();
  }

  private post(msg: ToWorker): void {
    this.worker.postMessage(msg);
  }
}
