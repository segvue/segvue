import { effect, signal, type ReadonlySignal } from '@preact/signals';
import { storedSetting } from './stored';

/** Which theme the user picked in settings. */
export type ThemeChoice = 'system' | 'light' | 'dark';
/** The theme a page actually shows. */
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'theme';
/**
 * The last theme shown, kept in the extension's localStorage, which every
 * SegVue page shares and can read before the first paint. chrome.storage is
 * read later, so without this a dark page would flash light first.
 */
export const THEME_CACHE_KEY = 'segvue.theme';

export function parseThemeChoice(raw: unknown): ThemeChoice {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

/**
 * The theme to show. "System" follows DevTools' own theme in the DevTools
 * panel (it can differ from the system's), and the system setting elsewhere.
 */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean, devtoolsTheme?: string): Theme {
  if (choice !== 'system') return choice;
  if (devtoolsTheme !== undefined) return devtoolsTheme === 'dark' ? 'dark' : 'light';
  return systemDark ? 'dark' : 'light';
}

export const themeSetting = storedSetting(THEME_KEY, parseThemeChoice);

const shown = signal<Theme>('light');
/** The theme on screen. Charts read it so they redraw in the new colours. */
export const currentTheme: ReadonlySignal<Theme> = shown;

function readCache(): ThemeChoice {
  try {
    return parseThemeChoice(localStorage.getItem(THEME_CACHE_KEY));
  } catch {
    return 'system';
  }
}

function writeCache(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_CACHE_KEY, choice);
  } catch {
    // Private or full storage: the page still follows chrome.storage, just later.
  }
}

let started = false;

/**
 * Puts the theme on <html> as data-theme and keeps it there as the setting,
 * the system theme or DevTools' theme changes. Call once per page, before
 * the first render.
 */
export function initTheme(options: { devtoolsTheme?: string } = {}): void {
  if (started) return;
  started = true;
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const systemDark = signal(media.matches);
  media.addEventListener('change', (e) => (systemDark.value = e.matches));
  // Until the stored choice arrives, show the last choice this browser saw.
  const choice = signal<ThemeChoice>(readCache());
  const stored = themeSetting.value;
  effect(() => {
    if (themeSetting.loaded.value) choice.value = stored.value;
  });
  effect(() => {
    const theme = resolveTheme(choice.value, systemDark.value, options.devtoolsTheme);
    shown.value = theme;
    root.dataset.theme = theme;
    writeCache(choice.value);
  });
}

/** Saves the user's pick; every open SegVue page follows. */
export function chooseTheme(next: ThemeChoice): Promise<boolean> {
  writeCache(next);
  return themeSetting.save(next);
}
