import { signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { bindStored, saveFailed, type StorageAreaLike, type StorageChangesLike } from '../src/lib/stored';

type Listener = Parameters<StorageChangesLike['addListener']>[0];

/** A storage area shared by several fake pages, firing change events like Chrome. */
function fakeStorage(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  const listeners: Listener[] = [];
  const area: StorageAreaLike = {
    get: async (key) => ({ [key]: data[key] }),
    set: async (items) => {
      Object.assign(data, items);
      const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }]));
      for (const fn of listeners) fn(changes, 'local');
    },
  };
  const changes: StorageChangesLike = { addListener: (fn) => listeners.push(fn) };
  return { area, changes, data, emit: (key: string, value: unknown, areaName = 'local') => listeners.forEach((fn) => fn({ [key]: { newValue: value } }, areaName)) };
}

const asBool = (raw: unknown) => raw === true;

describe('bindStored', () => {
  it('reads the saved value', async () => {
    const store = fakeStorage({ autoOpen: true });
    const value = signal(false);
    await bindStored(value, 'autoOpen', asBool, store.area, store.changes).ready;
    expect(value.value).toBe(true);
  });

  it('keeps two pages in step', async () => {
    const store = fakeStorage();
    const popup = signal(false);
    const about = signal(false);
    const a = bindStored(popup, 'autoOpen', asBool, store.area, store.changes);
    bindStored(about, 'autoOpen', asBool, store.area, store.changes);
    await a.save(true);
    expect(popup.value).toBe(true);
    expect(about.value).toBe(true);
    expect(store.data.autoOpen).toBe(true);
  });

  it('ignores other keys and other storage areas', async () => {
    const store = fakeStorage();
    const value = signal(false);
    await bindStored(value, 'autoOpen', asBool, store.area, store.changes).ready;
    store.emit('other', true);
    store.emit('autoOpen', true, 'sync');
    expect(value.value).toBe(false);
  });

  it('keeps a change that arrives before the first read finishes', async () => {
    const store = fakeStorage({ autoOpen: false });
    const value = signal(false);
    const binding = bindStored(value, 'autoOpen', asBool, store.area, store.changes);
    store.emit('autoOpen', true);
    await binding.ready;
    expect(value.value).toBe(true);
  });

  it('falls back when the value is removed or malformed', async () => {
    const store = fakeStorage({ autoOpen: 'yes' });
    const value = signal(true);
    await bindStored(value, 'autoOpen', asBool, store.area, store.changes).ready;
    expect(value.value).toBe(false);
  });

  it('shows the old value again when saving fails', async () => {
    const store = fakeStorage({ autoOpen: false });
    store.area.set = async () => {
      throw new Error('QUOTA_BYTES quota exceeded');
    };
    const value = signal(false);
    const binding = bindStored(value, 'autoOpen', asBool, store.area, store.changes);
    await binding.ready;
    const saving = binding.save(true);
    expect(value.value).toBe(true);
    expect(await saving).toBe(false);
    expect(value.value).toBe(false);
    expect(saveFailed.value).toBe(true);
  });

  it('keeps a newer change from another page when its own save fails', async () => {
    const store = fakeStorage({ autoOpen: false });
    let fail!: (e: Error) => void;
    store.area.set = () => new Promise((_, reject) => (fail = reject));
    const value = signal(false);
    const binding = bindStored(value, 'autoOpen', asBool, store.area, store.changes);
    await binding.ready;
    const saving = binding.save(true);
    store.emit('autoOpen', true);
    fail(new Error('gone'));
    expect(await saving).toBe(false);
    expect(value.value).toBe(true);
  });

  it('clears the failure after a save that works', async () => {
    saveFailed.value = true;
    const store = fakeStorage();
    const value = signal(false);
    const binding = bindStored(value, 'autoOpen', asBool, store.area, store.changes);
    expect(await binding.save(true)).toBe(true);
    expect(saveFailed.value).toBe(false);
  });

  it('shows the stored value after two overlapping saves both fail', async () => {
    const store = fakeStorage({ autoOpen: true });
    const rejects: Array<() => void> = [];
    store.area.set = () => new Promise<void>((_, reject) => rejects.push(() => reject(new Error('gone'))));
    const value = signal(false);
    const binding = bindStored(value, 'autoOpen', asBool, store.area, store.changes);
    await binding.ready;
    const first = binding.save(false);
    const second = binding.save(true);
    rejects[0]?.();
    await first;
    expect(value.value).toBe(true); // the newer save still decides
    rejects[1]?.();
    await second;
    expect({ shown: value.value, stored: store.data.autoOpen }).toEqual({ shown: true, stored: true });
  });

  it('keeps the first save when it worked and the second failed', async () => {
    const store = fakeStorage({ autoOpen: true });
    const value = signal(true);
    const binding = bindStored(value, 'autoOpen', asBool, store.area, store.changes);
    await binding.ready;
    expect(await binding.save(false)).toBe(true);
    store.area.set = async () => {
      throw new Error('gone');
    };
    expect(await binding.save(true)).toBe(false);
    expect({ shown: value.value, stored: store.data.autoOpen }).toEqual({ shown: false, stored: false });
  });
});
