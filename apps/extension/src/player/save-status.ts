import type { ExportPurpose } from '@segvue/core';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * The Save button's state across overlapping saves and worker restarts.
 * Each save gets an id. The worker answers exports in the order it got them,
 * so saves still waiting for their export are a queue. Only the newest save
 * decides what the button shows, so an older save that finishes late can't
 * overwrite a retry.
 */
export class SaveTracker {
  private seq = 0;
  /** Saves whose export the worker hasn't answered yet, oldest first. */
  private awaiting: number[] = [];

  constructor(private readonly show: (status: SaveStatus) => void) {}

  /** A save was asked for; returns its id. */
  request(): number {
    const id = ++this.seq;
    this.awaiting.push(id);
    this.show('saving');
    return id;
  }

  /** The worker answered a save's export; returns the id of the save it belongs to. */
  exportArrived(): number | undefined {
    return this.awaiting.shift();
  }

  /** An export failed in the worker. Only a failed save export fails a save; a failed download changes nothing. */
  exportFailed(purpose: ExportPurpose | undefined): void {
    if (purpose !== 'save') return;
    const id = this.awaiting.shift();
    if (id !== undefined) this.failed(id);
  }

  /** The save's session is in storage. */
  stored(id: number): void {
    if (id === this.seq) this.show('saved');
  }

  /** The save couldn't be made or stored. */
  failed(id: number): void {
    if (id === this.seq) this.show('failed');
  }

  /**
   * The worker was replaced or stopped: saves still waiting for it will never
   * be answered. A save already being written to storage carries on.
   */
  workerLost(): void {
    const lost = this.awaiting;
    this.awaiting = [];
    if (lost.includes(this.seq)) this.show('failed');
  }
}
