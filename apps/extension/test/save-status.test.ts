import { describe, expect, it } from 'vitest';
import { nextSaveStatus, type SaveEvent, type SaveStatus } from '../src/player/save-status';

const run = (events: SaveEvent[], start: SaveStatus = 'idle') => events.reduce(nextSaveStatus, start);

describe('nextSaveStatus', () => {
  it('keeps a save waiting when a download fails first, then marks it saved', () => {
    const steps: SaveStatus[] = [];
    let status: SaveStatus = 'idle';
    for (const e of [{ type: 'request' }, { type: 'exportFailed', purpose: 'download' }, { type: 'stored' }] as SaveEvent[]) {
      status = nextSaveStatus(status, e);
      steps.push(status);
    }
    expect(steps).toEqual(['saving', 'saving', 'saved']);
  });

  it('marks the save failed when its own export fails', () => {
    expect(run([{ type: 'request' }, { type: 'exportFailed', purpose: 'save' }])).toBe('failed');
  });

  it('leaves the status alone for an export error that names no purpose', () => {
    expect(run([{ type: 'request' }, { type: 'exportFailed', purpose: undefined }])).toBe('saving');
  });

  it('fails a save the restarted worker will never answer', () => {
    expect(run([{ type: 'request' }, { type: 'workerRestarted' }])).toBe('failed');
    expect(run([{ type: 'request' }, { type: 'stored' }, { type: 'workerRestarted' }])).toBe('saved');
  });

  it('marks a save failed when storage refuses it', () => {
    expect(run([{ type: 'request' }, { type: 'storeFailed' }])).toBe('failed');
  });
});
