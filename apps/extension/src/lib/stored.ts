import { signal, type ReadonlySignal, type Signal } from '@preact/signals';

/** The parts of chrome.storage a stored value needs, so tests can pass fakes. */
export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}
export interface StorageChangesLike {
  addListener(fn: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void): void;
}

export interface StoredBinding<T> {
  /** Resolves once the saved value has been read. */
  readonly ready: Promise<void>;
  /** Shows `next` at once and saves it; other pages follow through storage events. */
  save(next: T): Promise<void>;
}

/**
 * Keeps `target` equal to `key` in chrome.storage.local, including changes
 * made on other SegVue pages. `parse` turns a missing or malformed value
 * into a valid one.
 */
export function bindStored<T>(
  target: Signal<T>,
  key: string,
  parse: (raw: unknown) => T,
  area: StorageAreaLike = browser.storage.local,
  changes: StorageChangesLike = browser.storage.onChanged,
): StoredBinding<T> {
  // A change seen before the first read finishes is newer than what the read returns.
  let changed = false;
  changes.addListener((all, areaName) => {
    const change = all[key];
    if (areaName !== 'local' || !change) return;
    changed = true;
    target.value = parse(change.newValue);
  });
  const ready = area
    .get(key)
    .then((data) => {
      if (!changed) target.value = parse(data[key]);
    })
    .catch(() => undefined);
  return {
    ready,
    async save(next) {
      target.value = next;
      await area.set({ [key]: next });
    },
  };
}

export interface StoredSetting<T> {
  /** Reading it starts following storage. */
  readonly value: ReadonlySignal<T>;
  /** True once the saved value has been read, so a page needn't show the default first. */
  readonly loaded: ReadonlySignal<boolean>;
  load(): Promise<void>;
  save(next: T): Promise<void>;
}

/** A stored value as a signal, bound to storage the first time it is used. */
export function storedSetting<T>(key: string, parse: (raw: unknown) => T): StoredSetting<T> {
  const value = signal(parse(undefined));
  const loaded = signal(false);
  let binding: StoredBinding<T> | null = null;
  const bind = () => {
    if (!binding) {
      binding = bindStored(value, key, parse);
      void binding.ready.then(() => (loaded.value = true));
    }
    return binding;
  };
  return {
    get value() {
      bind();
      return value;
    },
    get loaded() {
      bind();
      return loaded;
    },
    load: () => bind().ready,
    save: (next) => bind().save(next),
  };
}
