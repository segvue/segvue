import type { NetRequest } from '@segvue/core';

/**
 * Requests on their way from the DevTools network log to the worker. They are
 * read asynchronously (a manifest's body comes later) and sent in batches, so
 * a Clear or a page change can land while some are still on their way. Each
 * reset starts a new round: a batch waiting to be sent is dropped, and work
 * started in an earlier round is dropped when it finishes.
 */
export class CaptureQueue {
  private pending: NetRequest[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private current = 0;
  private closed = false;

  constructor(
    private readonly send: (rows: NetRequest[]) => void,
    private readonly batchMs: number,
  ) {}

  /** The round now; pass it back with the rows that work started now produces. */
  get round(): number {
    return this.current;
  }

  /** Adds rows to the next batch, unless a reset came since their round began. */
  add(rows: readonly NetRequest[], round: number): void {
    if (this.closed || round !== this.current || rows.length === 0) return;
    this.pending.push(...rows);
    this.timer ??= setTimeout(() => this.flush(), this.batchMs);
  }

  /** Sends rows at once (the history read when the panel opens), unless a reset came since their round began. */
  sendNow(rows: readonly NetRequest[], round: number): void {
    if (this.closed || round !== this.current || rows.length === 0) return;
    this.send([...rows]);
  }

  /** Drops the waiting batch and anything still being read: for Clear, a page change and a new worker. */
  reset(): void {
    this.current += 1;
    this.pending = [];
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  close(): void {
    this.reset();
    this.closed = true;
  }

  private flush(): void {
    this.timer = null;
    const batch = this.pending;
    this.pending = [];
    if (batch.length) this.send(batch);
  }
}
