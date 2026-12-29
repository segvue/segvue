import { computed, effect, signal } from '@preact/signals';
import type { MediaKind } from '@segvue/core';
import type en from '../../public/_locales/en/messages.json';
import { formatMessage, type MessageBundle } from './messages';
import { bindStored, type StoredBinding } from './stored';

/** Message keys from public/_locales/en/messages.json. */
export type MessageKey = keyof typeof en;

/** 'auto' follows Chrome's display language. */
export type LanguageChoice = 'auto' | 'ko' | 'en' | 'ja';
export const LANGUAGES: Exclude<LanguageChoice, 'auto'>[] = ['ko', 'en', 'ja'];
/** Each language named in itself, so it can be found whatever the current language. */
export const LANGUAGE_NAMES: Record<Exclude<LanguageChoice, 'auto'>, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
};

type Language = Exclude<LanguageChoice, 'auto'>;

/**
 * Each language's text is its own chunk, loaded only when picked. With Auto,
 * pages use Chrome's own copy of the extension's messages and load none.
 */
const LOADERS: Record<Language, () => Promise<{ default: MessageBundle }>> = {
  en: () => import('../../public/_locales/en/messages.json'),
  ko: () => import('../../public/_locales/ko/messages.json'),
  ja: () => import('../../public/_locales/ja/messages.json'),
};
const bundles = signal<Partial<Record<Language, MessageBundle>>>({});
const loading = new Map<Language, Promise<void>>();

/** Loads a language's text once; t() re-renders its callers when it arrives. */
function ensureBundle(lang: Language): Promise<void> {
  let pending = loading.get(lang);
  if (!pending) {
    pending = LOADERS[lang]()
      .then((mod) => {
        bundles.value = { ...bundles.value, [lang]: mod.default };
      })
      .catch(() => {
        // Keep Chrome's own messages if the chunk can't load.
        loading.delete(lang);
      });
    loading.set(lang, pending);
  }
  return pending;
}
const STORAGE_KEY = 'uiLanguage';

/**
 * The chosen language. Components that call t() during render read this
 * signal, so they re-render by themselves when the language changes.
 */
const choice = signal<LanguageChoice>('auto');
let stored: StoredBinding<LanguageChoice> | null = null;

function chromeLanguage(): Exclude<LanguageChoice, 'auto'> {
  const base = browser.i18n.getUILanguage().toLowerCase().split('-')[0];
  return base === 'ko' || base === 'ja' ? base : 'en';
}

function parseChoice(value: unknown): LanguageChoice {
  return value === 'ko' || value === 'en' || value === 'ja' ? value : 'auto';
}

const language = computed(() => (choice.value === 'auto' ? chromeLanguage() : choice.value));

/** The language pages show now. */
export function currentLanguage(): Exclude<LanguageChoice, 'auto'> {
  return language.value;
}

export function languageChoice(): LanguageChoice {
  return choice.value;
}

/** UI language for Intl formatting, e.g. "ko". */
export function uiLocale(): string {
  return choice.value === 'auto' ? browser.i18n.getUILanguage() : choice.value;
}

export function t(key: MessageKey, substitutions?: string | string[]): string {
  // Chrome's messages have no plurals: a key may have a "_one" form, used when its first value is 1.
  const first = Array.isArray(substitutions) ? substitutions[0] : substitutions;
  if (first === '1') {
    const one = lookup(`${key}_one`, substitutions);
    if (one) return one;
  }
  return lookup(key, substitutions) || key;
}

function lookup(key: string, substitutions?: string | string[]): string {
  const value = choice.value;
  // Until a picked language has loaded, Chrome's own messages stand in.
  const entry = value === 'auto' ? undefined : bundles.value[value]?.[key as MessageKey];
  if (entry) return formatMessage(entry, substitutions);
  return browser.i18n.getMessage(key as MessageKey, substitutions);
}

/**
 * Reads the saved language before the first render, follows changes made on
 * any other SegVue page, and keeps the static page text in step.
 */
export async function initLanguage(): Promise<void> {
  try {
    stored = bindStored(choice, STORAGE_KEY, parseChoice);
    await stored.ready;
    // Load the saved language before the first render, so pages don't flash another one.
    if (choice.value !== 'auto') await ensureBundle(choice.value);
  } catch {
    // Storage unavailable: stay on Chrome's language.
  }
  // A change made on another page loads that language here too.
  effect(() => {
    const value = choice.value;
    if (value !== 'auto') void ensureBundle(value);
  });
  effect(localizeDocument);
}

export async function setLanguage(next: LanguageChoice): Promise<void> {
  if (next !== 'auto') await ensureBundle(next);
  if (stored) await stored.save(next);
  else choice.value = next;
}

export function kindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'main':
      return t('kindMain');
    case 'video':
      return t('kindVideo');
    case 'audio':
      return t('kindAudio');
    case 'subtitle':
      return t('kindSubtitle');
    default:
      return t('kindUnknown');
  }
}

/** Sets document language and fills elements marked with data-i18n. */
export function localizeDocument(): void {
  document.documentElement.lang = currentLanguage();
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n as MessageKey);
  }
}
