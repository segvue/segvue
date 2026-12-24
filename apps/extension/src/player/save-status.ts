import type { ExportPurpose } from '@segvue/core';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

/** What happened to a save, in the order the player page learns of it. */
export type SaveEvent =
  | { type: 'request' }
  | { type: 'exportFailed'; purpose: ExportPurpose | undefined }
  | { type: 'stored' }
  | { type: 'storeFailed' }
  | { type: 'workerRestarted' };

/**
 * The Save button's state after `event`. Only a failure of the save itself
 * marks it failed: a download that fails while a save is on its way leaves
 * the save waiting for its own reply.
 */
export function nextSaveStatus(current: SaveStatus, event: SaveEvent): SaveStatus {
  switch (event.type) {
    case 'request':
      return 'saving';
    case 'exportFailed':
      return event.purpose === 'save' && current === 'saving' ? 'failed' : current;
    case 'stored':
      return 'saved';
    case 'storeFailed':
      return 'failed';
    case 'workerRestarted':
      // The new worker never answers what the old one was asked.
      return current === 'saving' ? 'failed' : current;
  }
}
