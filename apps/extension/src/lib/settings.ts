import { signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { ALL_SITES, AUTO_OPEN_KEY } from './auto-open';
import { KEEP_RECENT_KEY, parseKeepRecent, parseRecent, RECENT_KEY } from './recent';
import { parseGoal } from '@segvue/core';
import { storedSetting } from './stored';
import { GOAL_KEY } from './goal-key';
import { parseRefetch, REFETCH_KEY } from './net-watch';

/** Settings shared by every SegVue page, kept in step across pages. */
export const autoOpenSetting = storedSetting(AUTO_OPEN_KEY, (raw) => raw === true);
export const recentStreams = storedSetting(RECENT_KEY, parseRecent);
/** Whether the popup remembers the last addresses played. */
export const keepRecentSetting = storedSetting(KEEP_RECENT_KEY, parseKeepRecent);
/** Whether exported files and saved sessions keep each address's query (signed tokens). Off by default. */
export const fullUrlsSetting = storedSetting('exportFullUrls', (raw) => raw === true);
/** The support line after an export, once closed, stays closed on every page. */
/** Which stream diagnosis goal the summary uses, on every page. The storage key keeps its first name. */
export const goalSetting = storedSetting(GOAL_KEY, parseGoal);
/** Whether the background may fetch a watched page's playlists again to read them. On by default. */
export const refetchSetting = storedSetting(REFETCH_KEY, parseRefetch);
export const supportNoteDismissed = storedSetting('supportNoteDismissed', (raw) => raw === true);

let access: Signal<boolean> | null = null;

/** Whether SegVue may read all http(s) sites, following grants and removals. */
export function allSitesAccess(): ReadonlySignal<boolean> {
  if (access) return access;
  const value = signal<boolean>(false);
  access = value;
  const check = () => void browser.permissions.contains({ origins: ALL_SITES }).then((has) => (value.value = has));
  check();
  browser.permissions.onAdded.addListener(check);
  browser.permissions.onRemoved.addListener(check);
  return value;
}
