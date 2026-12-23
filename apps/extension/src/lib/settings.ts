import { signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { ALL_SITES, AUTO_OPEN_KEY } from './auto-open';
import { parseRecent, RECENT_KEY } from './recent';
import { parsePerspective } from './guide';
import { storedSetting } from './stored';

/** Settings shared by every SegVue page, kept in step across pages. */
export const autoOpenSetting = storedSetting(AUTO_OPEN_KEY, (raw) => raw === true);
export const recentStreams = storedSetting(RECENT_KEY, parseRecent);
/** The support line after an export, once closed, stays closed on every page. */
/** Which reading-guide perspective the summary uses, on every page. */
export const perspectiveSetting = storedSetting('perspective', parsePerspective);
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
