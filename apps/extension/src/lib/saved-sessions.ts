import { isSavedSession, type SavedSession } from '@segvue/core';

/**
 * Saved sessions in chrome.storage.local, one key each, so two pages saving at
 * once can't overwrite each other. Kept on this computer only.
 */
const PREFIX = 'savedSession:';
/** The oldest go once there are more than this. */
export const SAVED_MAX = 50;

export const newSessionId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function listSaved(): Promise<SavedSession[]> {
  const all = await browser.storage.local.get(null);
  return Object.entries(all)
    .filter(([key, value]) => key.startsWith(PREFIX) && isSavedSession(value))
    .map(([, value]) => value as SavedSession)
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function storeSaved(session: SavedSession): Promise<void> {
  await browser.storage.local.set({ [PREFIX + session.id]: session });
  const all = await listSaved();
  const extra = all.slice(SAVED_MAX).map((s) => PREFIX + s.id);
  if (extra.length) await browser.storage.local.remove(extra);
}

export async function removeSaved(id: string): Promise<void> {
  await browser.storage.local.remove(PREFIX + id);
}

/** Calls back when a saved session is added or removed on any SegVue page. */
export function onSavedChange(fn: () => void): () => void {
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area === 'local' && Object.keys(changes).some((key) => key.startsWith(PREFIX))) fn();
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

export const compareUrl = () => browser.runtime.getURL('/compare.html');

/** The picks whose session still exists; the same array when none went, so nothing redraws. */
export function keepExisting(picked: string[], sessions: readonly SavedSession[]): string[] {
  const ids = new Set(sessions.map((s) => s.id));
  const kept = picked.filter((id) => ids.has(id));
  return kept.length === picked.length ? picked : kept;
}
