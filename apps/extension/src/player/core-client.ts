import type { ExportFile, ExportKind, ExportMeta, FromWorker, Inspection, NetRequest, NetworkSnapshot, RawEvent, Snapshot, StreamProtocol, ToWorker } from '@segvue/core';

export interface CoreHandlers {
  onSnapshot?(snapshot: Snapshot): void;
  onInspecting?(): void;
  onInspection?(inspection: Inspection): void;
  onExport?(file: ExportFile): void;
  onNetwork?(snapshot: NetworkSnapshot): void;
}

/** UI-thread handle to the core worker. */
export class CoreClient {
  private readonly worker: Worker;

  constructor(handlers: CoreHandlers) {
    this.worker = new Worker(new URL('../worker/core.worker.ts', import.meta.url), {
      type: 'module',
      name: 'segvue-core',
    });
    this.worker.onmessage = (event: MessageEvent<FromWorker>) => {
      const msg = event.data;
      if (msg.type === 'snapshot') handlers.onSnapshot?.(msg.snapshot);
      else if (msg.type === 'inspecting') handlers.onInspecting?.();
      else if (msg.type === 'inspection') handlers.onInspection?.(msg.inspection);
      else if (msg.type === 'export') handlers.onExport?.(msg.file);
      else if (msg.type === 'net') handlers.onNetwork?.(msg.snapshot);
    };
  }

  send(events: RawEvent[]): void {
    this.post({ type: 'events', events });
  }

  reset(): void {
    this.post({ type: 'reset' });
  }

  inspect(url: string, protocol: StreamProtocol): void {
    this.post({ type: 'inspect', url, protocol });
  }

  requestExport(kind: ExportKind, meta: ExportMeta): void {
    this.post({ type: 'export', kind, meta });
  }

  sendNetwork(requests: NetRequest[]): void {
    this.post({ type: 'net', requests });
  }

  resetNetwork(): void {
    this.post({ type: 'netReset' });
  }

  exportNetwork(): void {
    this.post({ type: 'netExport' });
  }

  terminate(): void {
    this.worker.terminate();
  }

  private post(msg: ToWorker): void {
    this.worker.postMessage(msg);
  }
}
