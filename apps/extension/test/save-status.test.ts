import { describe, expect, it } from 'vitest';
import { SaveTracker, type SaveStatus } from '../src/player/save-status';

function tracker() {
  const shown: SaveStatus[] = [];
  return { t: new SaveTracker((s) => shown.push(s)), shown, last: () => shown[shown.length - 1] };
}

describe('SaveTracker', () => {
  it('keeps a save waiting when a download fails first, then marks it saved', () => {
    const { t, shown } = tracker();
    t.request();
    t.exportFailed('download');
    const id = t.exportArrived();
    t.stored(id as number);
    expect(shown).toEqual(['saving', 'saved']);
  });

  it('fails a save when its own export fails', () => {
    const { t, last } = tracker();
    t.request();
    t.exportFailed('save');
    expect(last()).toBe('failed');
  });

  it('ignores an export error that names no purpose', () => {
    const { t, last } = tracker();
    t.request();
    t.exportFailed(undefined);
    expect(last()).toBe('saving');
  });

  it('fails a save the lost worker will never answer, and the retry decides from then on', () => {
    const { t, last } = tracker();
    t.request();
    t.workerLost();
    expect(last()).toBe('failed');
    const retry = t.request();
    expect(last()).toBe('saving');
    expect(t.exportArrived()).toBe(retry);
    t.stored(retry);
    expect(last()).toBe('saved');
  });

  it('lets a save already being written finish when the worker restarts', () => {
    const { t, last } = tracker();
    const id = t.request();
    expect(t.exportArrived()).toBe(id);
    t.workerLost();
    expect(last()).toBe('saving');
    t.stored(id);
    expect(last()).toBe('saved');
  });

  it("doesn't let an older save that finishes late overwrite a newer one", () => {
    const { t, last } = tracker();
    const first = t.request();
    t.exportArrived();
    const second = t.request();
    t.stored(first);
    expect(last()).toBe('saving');
    t.exportArrived();
    t.failed(second);
    expect(last()).toBe('failed');
    t.stored(first);
    expect(last()).toBe('failed');
  });
});
