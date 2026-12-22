import type { RawEvent, Snapshot } from './types';

/** Messages from the UI thread to the core worker. */
export type ToWorker =
  | { type: 'events'; events: RawEvent[] }
  | { type: 'reset' };

/** Messages from the core worker to the UI thread. */
export type FromWorker = { type: 'snapshot'; snapshot: Snapshot };
