import { CAPTURE_FORMAT, CAPTURE_FORMAT_VERSION, CaptureRecorder, sanitizeCapture } from '@segvue/core';
import type { Capture, ExportFile, ExportKind, ExportMeta, ExportPurpose, FromWorker, GoalChoice, Inspection, NetRequest, NetworkView, PlayerView, RawEvent, RequestOptions, StreamProtocol, ToWorker } from '@segvue/core';

export interface CoreHandlers {
  onView?(view: PlayerView): void;
  onInspecting?(): void;
  /** The check in progress was dropped; no result will come. */
  onInspectCancelled?(): void;
  onInspection?(inspection: Inspection): void;
  onExport?(file: ExportFile, purpose: ExportPurpose): void;
  onNetwork?(view: NetworkView): void;
  /** A message failed in the worker; the worker carries on. */
  onError?(during: ToWorker['type'], message: string, purpose?: ExportPurpose): void;
  /** The worker stopped and a new one took its place, empty. Send it what it needs again. */
  onRestart?(): void;
  /** The worker kept crashing and won't be started again. Every request from now on fails at once. */
  onStopped?(): void;
}

/** A worker that keeps crashing is not restarted more than this. */
const MAX_RESTARTS = 3;

/** UI-thread handle to the core worker. Restarts the worker if it crashes. */
export class CoreClient {
  private worker: Worker;
  private restarts = 0;
  private terminated = false;
  private stopped = false;
  /** What this client fed the core, kept only when asked for, so it can be saved as a capture. */
  private readonly events: CaptureRecorder<RawEvent> | null;
  private readonly requests: CaptureRecorder<NetRequest> | null;

  constructor(
    private readonly handlers: CoreHandlers,
    options: { record?: boolean } = {},
  ) {
    this.events = options.record ? new CaptureRecorder<RawEvent>() : null;
    this.requests = options.record ? new CaptureRecorder<NetRequest>() : null;
    this.worker = this.spawn();
  }

  /** The input recorded since the last reset, without tokens; null when this client doesn't record. */
  capture(source: Capture['source'], goal: GoalChoice, appVersion: string): Capture | null {
    const base = { format: CAPTURE_FORMAT, formatVersion: CAPTURE_FORMAT_VERSION, appVersion, goal } as const;
    if (source === 'player' && this.events) return sanitizeCapture({ ...base, source, events: this.events.take(), ...(this.events.truncated ? { truncated: true } : {}) });
    if (source === 'panel' && this.requests) return sanitizeCapture({ ...base, source, requests: this.requests.take(), ...(this.requests.truncated ? { truncated: true } : {}) });
    return null;
  }

  private spawn(): Worker {
    const worker = new Worker(new URL('../worker/core.worker.ts', import.meta.url), {
      type: 'module',
      name: 'segvue-core',
    });
    worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.crashed(event.message || 'worker error');
    };
    worker.onmessageerror = () => this.handlers.onError?.('events', 'message could not be read');
    return worker;
  }

  private receive(msg: FromWorker): void {
    const h = this.handlers;
    switch (msg.type) {
      case 'view':
        return h.onView?.(msg.view);
      case 'inspecting':
        return h.onInspecting?.();
      case 'inspectCancelled':
        return h.onInspectCancelled?.();
      case 'inspection':
        return h.onInspection?.(msg.inspection);
      case 'export':
        return h.onExport?.(msg.file, msg.purpose);
      case 'net':
        return h.onNetwork?.(msg.view);
      case 'error':
        return h.onError?.(msg.during, msg.message, msg.purpose);
    }
  }

  private crashed(message: string): void {
    if (this.terminated) return;
    this.worker.terminate();
    this.handlers.onError?.('events', message);
    if (this.restarts >= MAX_RESTARTS) {
      this.stopped = true;
      this.handlers.onStopped?.();
      return;
    }
    this.restarts += 1;
    this.worker = this.spawn();
    this.handlers.onRestart?.();
  }

  send(events: RawEvent[]): void {
    if (events.some((e) => e.type === 'session')) this.events?.clear();
    this.events?.add(events);
    this.post({ type: 'events', events });
  }

  reset(): void {
    this.events?.clear();
    this.post({ type: 'reset' });
  }

  inspect(url: string, protocol: StreamProtocol, request?: RequestOptions): void {
    this.post({ type: 'inspect', url, protocol, request });
  }

  requestExport(kind: ExportKind, meta: ExportMeta, purpose: ExportPurpose = 'download'): void {
    this.post({ type: 'export', kind, meta, purpose });
  }

  sendNetwork(requests: NetRequest[]): void {
    this.requests?.add(requests);
    this.post({ type: 'net', requests });
  }

  resetNetwork(): void {
    this.requests?.clear();
    this.post({ type: 'netReset' });
  }

  exportNetwork(fullUrls = false): void {
    this.post({ type: 'netExport', fullUrls });
  }

  terminate(): void {
    this.terminated = true;
    this.worker.terminate();
  }

  private post(msg: ToWorker): void {
    if (!this.stopped) {
      this.worker.postMessage(msg);
      return;
    }
    // No worker will answer: fail the request now, as the worker would have, instead of dropping it.
    if (msg.type === 'events' || msg.type === 'net') return;
    const purpose = msg.type === 'export' ? msg.purpose : msg.type === 'netExport' ? 'download' : undefined;
    queueMicrotask(() => this.handlers.onError?.(msg.type, 'analysis stopped', purpose));
  }
}
